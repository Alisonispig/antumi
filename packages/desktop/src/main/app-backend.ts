import { compareVersions, type CoreEndpoint } from '@antumi/protocol'
import { hostKey, hostLocation, type BackendAccess, type BackendLocation, type BackendLocationState, type ConnectedHost, type HostKey, type HostStartup, type SaveBackendServer, type SavedSshServer } from '../shared/backend-location'
import { readBackendLocation, writeBackendLocation } from './backend-location'
import { readSavedServers, SAVED_SERVER_LIMIT, writeSavedServers } from './backend-servers'
import { BackendSessions, type BackendSessionsParts } from './backend-sessions'
import type { CurrentHost } from './browser/browser-partitions'
import { backendAccess, type BackendFiles } from './linux-backend/backend-elsewhere'
import { LocalSession } from './local-session'
import { SessionOpener, type SessionOpenerOptions } from './session-opener'
import type { WatchedBackend } from './watched-backends'
import { listDistros } from './wsl/wsl-distros'

// The one host this app is on today, out of those BackendSessions can hold: where the user chose to
// run the backend, on this machine as ever, in a WSL distro (docs/WSL.md) or on a server over SSH
// (docs/REMOTE.md), with this machine's as what it falls back to when the chosen one will not start.
// The rest of main asks the sessions what a host's backend can do, never which kind it is.

export type AppBackendOptions = SessionOpenerOptions & {
  // The user's choice, beside the app's other preferences.
  locationFile: string
  // The servers kept for the location picker, beside the choice.
  serversFile: string
  onSshStartup?: (startup: HostStartup) => void
  onCoreReady?: (host: HostKey, endpoint: CoreEndpoint) => void
  // The hosts the app is on, when that is no longer what hosts() answered.
  onHostsChanged?: (hosts: ConnectedHost[]) => void
}

export class AppBackend {
  readonly sessions: BackendSessions
  private chosen: BackendLocation = { kind: 'local' }
  private servers: SavedSshServer[] = []
  private serversLoaded = false
  // The host chosen as the app started, which it is not on if that one did not start.
  private wanted: HostKey = 'local'
  // The host the app is on, or is getting to; null until the choice is read.
  private on: HostKey | null = null
  private stopped = false
  private choiceRead: Promise<void> | null = null
  private decided: Promise<void> | null = null
  private started: Promise<void> | null = null
  private readonly opener: SessionOpener

  // Tests stand their own sessions in.
  constructor(private readonly options: AppBackendOptions, parts: Partial<Pick<BackendSessionsParts, 'local' | 'open'>> = {}) {
    const opener = new SessionOpener(options)
    this.opener = opener
    this.sessions = new BackendSessions({
      local: parts.local ?? new LocalSession((endpoint) => options.onCoreReady?.('local', endpoint)),
      open: parts.open ?? ((location, reports) => opener.open(location, reports)),
      onCoreReady: (host, endpoint) => options.onCoreReady?.(host, endpoint),
      onSshStartup: (host, progress) => options.onSshStartup?.({ host, progress })
    })
  }

  // Starts the backend where the user chose, once. One elsewhere that will not start leaves the app
  // on this machine's, and `state` saying why.
  start(): Promise<void> {
    this.started ??= this.decide().then(async () => {
      if (this.stopped) return
      await Promise.all(this.connectedHosts().map((host) => this.sessions.start(this.locationOf(host))))
    })
    return this.started
  }

  private readChoice(): Promise<void> {
    this.choiceRead ??= (async () => {
      await this.loadServers()
      this.chosen = await readBackendLocation(this.options.locationFile)
      this.wanted = hostKey(this.chosen)
      this.on = this.wanted
    })()
    return this.choiceRead
  }

  // Which host this is: the chosen one once it runs, else this machine.
  private decide(): Promise<void> {
    this.decided ??= (async () => {
      await this.readChoice()
      await this.sessions.connect(this.chosen).catch((error: unknown) => console.error('[antumi] the chosen backend did not start', error))
      if (this.stopped || this.wanted === 'local') return
      if (!this.sessions.connected(this.wanted)) this.on = 'local'
      this.options.onHostsChanged?.(this.listed())
    })()
    return this.decided
  }

  // The hosts the app is on: one, for as long as a choice is applied by restarting.
  private connectedHosts(): HostKey[] {
    return this.on !== null && this.sessions.connected(this.on) ? [this.on] : []
  }

  // The host a window named, if the app is on it; null refuses the rest, so nothing asked of one
  // machine is ever done on another. This machine too, when the app is on a server.
  connected(host: unknown): HostKey | null {
    return this.connectedHosts().find((each) => each === host) ?? null
  }

  // The same, once it is known which host the app is on.
  async settled(host: unknown): Promise<HostKey | null> {
    await this.decide()
    return this.connected(host)
  }

  // Waits for no backend: one that is still starting is listed as that.
  async hosts(): Promise<ConnectedHost[]> {
    await this.readChoice()
    return this.listed()
  }

  private listed(): ConnectedHost[] {
    if (this.on === null) return []
    const location = this.locationOf(this.on)
    return [{
      key: this.on,
      location,
      name: (location.kind === 'ssh' ? this.serverName(location.host) : undefined) ?? null,
      access: this.sessions.access(this.on),
      state: this.sessions.connected(this.on) ? 'up' : 'starting',
      problem: this.sessions.problem(this.on)
    }]
  }

  // A host's place, with the consent its server was given.
  private locationOf(host: HostKey): BackendLocation {
    const location = hostLocation(host) ?? { kind: 'local' }
    if (location.kind !== 'ssh') return location
    const consent = this.chosen.kind === 'ssh' && this.chosen.host === location.host
      ? this.chosen.allowSharedStorage === true
      : this.servers.find((server) => server.host === location.host)?.allowSharedStorage === true
    return { ...location, ...(consent ? { allowSharedStorage: true } : {}) }
  }

  // One host's failure keeps no other from being looked after.
  async replaceOldDaemon(): Promise<void> {
    await this.decide()
    const failed = (await Promise.allSettled(this.connectedHosts().map((host) => this.sessions.replaceOldDaemon(host)))).find((each) => each.status === 'rejected')
    if (failed) throw failed.reason
  }

  // Whose the browser's shared session is, when that is not on record yet.
  async currentHost(): Promise<CurrentHost> {
    await this.decide()
    return { host: this.on ?? 'local', settled: this.on === this.wanted }
  }

  // Lets the cores use the built-in browser. Only of hosts the app is on: a core of this machine, left
  // running from before, must not find the browser as its own while the app is on a server.
  async joinBrowser(browser: Parameters<BackendSessions['joinBrowser']>[1]): Promise<void> {
    await this.decide()
    await Promise.all(this.connectedHosts().map((host) => this.sessions.joinBrowser(host, browser)))
  }

  // Where the backend runs, and whether this machine reaches its files, for the renderer.
  access(): BackendAccess {
    return this.sessions.access(this.on ?? 'local') ?? backendAccess(null)
  }

  // A path chosen on this machine as core names it; null for one core cannot reach.
  toBackendPath(path: string): string | null {
    return this.sessions.toBackendPath(this.on ?? 'local', path)
  }

  // A path core named as this machine opens it; null for one with no spelling here.
  fromBackendPath(path: string): string | null {
    return this.sessions.fromBackendPath(this.on ?? 'local', path)
  }

  // Where a folder dialog opens when the renderer names no place; the system's own choice when
  // undefined.
  dialogStart(): string | undefined {
    return this.sessions.dialogStart(this.on ?? 'local')
  }

  // The backend's files where this machine has no path to them, read and put through its way
  // there; null where it opens them by path (this machine, WSL).
  files(): BackendFiles | null {
    return this.sessions.files(this.on ?? 'local')
  }

  async state(): Promise<BackendLocationState> {
    await this.decide()
    const wsl = await this.opener.wslSupported()
    const listed = wsl ? await listDistros() : null
    return {
      wsl,
      ssh: await this.opener.sshSupported(),
      chosen: this.chosen,
      servers: this.servers,
      running: this.locationOf(this.on ?? 'local').kind,
      newerBackend: this.newerBackend(),
      distros: listed?.status === 'ok' ? listed.distros.map(({ name, version, isDefault }) => ({ name, version, isDefault })) : wsl ? null : [],
      problem: this.sessions.problem(this.wanted)
    }
  }

  // The version of a backend newer than this app, which a server several apps reach keeps.
  private newerBackend(): string | null {
    const version = this.sessions.coreVersion(this.on ?? 'local')
    return version && compareVersions(version, this.options.version) > 0 ? version : null
  }

  // Kept for the next start: the app talks to one backend for as long as it runs.
  async choose(location: BackendLocation): Promise<void> {
    await writeBackendLocation(this.options.locationFile, location)
    this.chosen = location
    if (location.kind === 'ssh') await this.rememberServer(location)
  }

  // A saved server keeps the consent it was last used with, so switching back needs no new prompt.
  private async rememberServer(location: Extract<BackendLocation, { kind: 'ssh' }>): Promise<void> {
    await this.loadServers()
    if (!this.servers.some((server) => server.host === location.host)) return
    this.servers = this.servers.map((server) => server.host === location.host
      ? {
          host: server.host,
          ...(server.name ? { name: server.name } : {}),
          ...(location.allowSharedStorage === true ? { allowSharedStorage: true } : {})
        }
      : server)
    await writeSavedServers(this.options.serversFile, this.servers)
  }

  private async loadServers(): Promise<void> {
    if (this.serversLoaded) return
    this.servers = await readSavedServers(this.options.serversFile)
    this.serversLoaded = true
  }

  // Keep or forget a server for the picker; this changes no running backend.
  async setServerSaved(request: SaveBackendServer): Promise<SavedSshServer[]> {
    await this.loadServers()
    const existing = this.servers.find((saved) => saved.host === request.host)
    // A name left out keeps the one it had; an empty one takes it away.
    const name = request.name === undefined ? existing?.name : request.name.trim() || undefined
    const allow = request.allowSharedStorage === undefined ? existing?.allowSharedStorage === true : request.allowSharedStorage === true
    const server: SavedSshServer = {
      host: request.host,
      ...(name ? { name } : {}),
      ...(allow ? { allowSharedStorage: true } : {})
    }
    this.servers = request.saved
      ? [server, ...this.servers.filter((saved) => saved.host !== request.host)].slice(0, SAVED_SERVER_LIMIT)
      : this.servers.filter((saved) => saved.host !== request.host)
    await writeSavedServers(this.options.serversFile, this.servers)
    if (this.connected(`ssh:${request.host}`)) this.options.onHostsChanged?.(this.listed())
    return this.servers
  }

  // What the user calls a kept server, for notifications about it.
  serverName(host: string): string | undefined {
    return this.servers.find((server) => server.host === host)?.name
  }

  // Where this app actually talks to, after a chosen one that would not start fell back here.
  async runningLocation(): Promise<BackendLocation> {
    await this.decide()
    return this.locationOf(this.on ?? 'local')
  }

  // A backend this app is not on, only to be watched: it is never installed or started here. Null
  // where there is nothing to watch yet, as inside WSL.
  watch(location: BackendLocation): WatchedBackend | null {
    return this.opener.watch(location)
  }

  // Lets go of every tunnel; daemon and core run on wherever they are. Nothing is started any more,
  // so a server given up on halfway does not bring up this machine's backend as the app quits.
  stop(): void {
    this.stopped = true
    this.sessions.stopAll()
  }
}
