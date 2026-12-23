import { compareVersions, type CoreEndpoint } from '@antumi/protocol'
import { antumiPaths } from '@antumi/protocol/node'
import { hostKey, type BackendAccess, type BackendLocation, type BackendLocationState, type HostKey, type SaveBackendServer, type SavedSshServer, type SshStartupProgress } from '../shared/backend-location'
import { readBackendLocation, writeBackendLocation } from './backend-location'
import { readSavedServers, SAVED_SERVER_LIMIT, writeSavedServers } from './backend-servers'
import { BackendSessions, type BackendSessionsParts } from './backend-sessions'
import { backendAccess, type BackendFiles } from './linux-backend/backend-elsewhere'
import { LocalSession } from './local-session'
import { SessionOpener, type SessionOpenerOptions } from './session-opener'
import type { WatchedBackend } from './watched-backends'
import { listDistros } from './wsl/wsl-distros'

// The one host this app is on today, out of those BackendSessions can hold: where the user chose to
// run the backend, on this machine as ever, in a WSL distro (docs/WSL.md) or on a server over SSH
// (docs/REMOTE.md), with this machine's as what it falls back to when the chosen one will not start.
// The rest of main asks here what the backend can do, never which kind it is.

export type AppBackendOptions = SessionOpenerOptions & {
  // The user's choice, beside the app's other preferences.
  locationFile: string
  // The servers kept for the location picker, beside the choice.
  serversFile: string
  // The browser host's file when core is not on this machine to read the usual one.
  privateHostFile: string
  onSshStartup?: (progress: SshStartupProgress) => void
  onCoreReady?: (endpoint: CoreEndpoint) => void
}

export class AppBackend {
  private chosen: BackendLocation = { kind: 'local' }
  private servers: SavedSshServer[] = []
  private serversLoaded = false
  // The host chosen as the app started, which it is not on if that one did not start.
  private wanted: HostKey = 'local'
  // The host the app is on: this machine until the chosen one runs.
  private host: HostKey = 'local'
  private decided: Promise<BackendLocation> | null = null
  private started: Promise<void> | null = null
  private readonly opener: SessionOpener
  private readonly sessions: BackendSessions

  // Tests stand their own sessions in.
  constructor(private readonly options: AppBackendOptions, parts: Partial<Pick<BackendSessionsParts, 'local' | 'open'>> = {}) {
    const opener = new SessionOpener(options)
    this.opener = opener
    this.sessions = new BackendSessions({
      local: parts.local ?? new LocalSession(options.onCoreReady),
      open: parts.open ?? ((location, reports) => opener.open(location, reports)),
      onCoreReady: (_host, endpoint) => options.onCoreReady?.(endpoint),
      onSshStartup: (_host, progress) => options.onSshStartup?.(progress)
    })
  }

  // Starts the backend where the user chose, once. One elsewhere that will not start leaves the app
  // on this machine's, and `state` saying why.
  start(): Promise<void> {
    this.started ??= this.decide().then(async (location) => { await this.sessions.start(location) })
    return this.started
  }

  // Which host this is: the chosen one once it runs, else this machine.
  private decide(): Promise<BackendLocation> {
    this.decided ??= (async () => {
      await this.loadServers()
      this.chosen = await readBackendLocation(this.options.locationFile)
      const chosen = this.chosen
      const wanted = hostKey(chosen)
      this.wanted = wanted
      await this.sessions.connect(chosen)
      if (!this.sessions.connected(wanted)) return { kind: 'local' }
      this.host = wanted
      return chosen
    })()
    return this.decided
  }

  // Available before decide() finishes, including to a renderer that opened midway through startup.
  sshStartup(): SshStartupProgress | null {
    return this.sessions.sshStartup(this.wanted)
  }

  // Nothing until it is known which host this is: the renderer must not find this machine's core
  // while the chosen one is still starting.
  async coreEndpoint(): Promise<CoreEndpoint | null> {
    await this.decide()
    return this.sessions.endpoint(this.host)
  }

  // Asked while a window looks for core. Not before the launch's own start is over, which may yet
  // fall back to this machine.
  restoreCore(): void {
    void this.started?.catch(() => {}).then(() => this.sessions.restoreCore(this.host))
  }

  async replaceOldDaemon(): Promise<void> {
    await this.decide()
    await this.sessions.replaceOldDaemon(this.host)
  }

  // Where the browser host says it listens. Core elsewhere is told through the tunnel instead, and
  // a core of this machine, left running from before, must not find the host as its own.
  browserHostFile(): string {
    return this.access().where ? this.options.privateHostFile : antumiPaths().browserHostFile
  }

  browserHostStarted(host: { port: number; token: string }): void {
    this.sessions.setBrowserHost(this.host, host)
  }

  // Where the backend runs, and whether this machine reaches its files, for the renderer.
  access(): BackendAccess {
    return this.sessions.access(this.host) ?? backendAccess(null)
  }

  // A path chosen on this machine as core names it; null for one core cannot reach.
  toBackendPath(path: string): string | null {
    return this.sessions.toBackendPath(this.host, path)
  }

  // A path core named as this machine opens it; null for one with no spelling here.
  fromBackendPath(path: string): string | null {
    return this.sessions.fromBackendPath(this.host, path)
  }

  // Where a folder dialog opens when the renderer names no place; the system's own choice when
  // undefined.
  dialogStart(): string | undefined {
    return this.sessions.dialogStart(this.host)
  }

  // The backend's files where this machine has no path to them, read and put through its way
  // there; null where it opens them by path (this machine, WSL).
  files(): BackendFiles | null {
    return this.sessions.files(this.host)
  }

  // The proxy the built-in browser goes out through, so a page reaches what the backend's machine
  // does (a dev server on its localhost); null where it goes out from here.
  async browserProxy(): Promise<string | null> {
    await this.decide()
    const port = await this.sessions.socksPort(this.host)
    return port === null ? null : `socks5://127.0.0.1:${port}`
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
      running: this.access().where?.kind ?? 'local',
      newerBackend: this.newerBackend(),
      distros: listed?.status === 'ok' ? listed.distros.map(({ name, version, isDefault }) => ({ name, version, isDefault })) : wsl ? null : [],
      problem: this.sessions.problem(this.wanted)
    }
  }

  // The version of a backend newer than this app, which a server several apps reach keeps.
  private newerBackend(): string | null {
    const version = this.sessions.coreVersion(this.host)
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
    return this.servers
  }

  // What the user calls a kept server, for notifications about it.
  serverName(host: string): string | undefined {
    return this.servers.find((server) => server.host === host)?.name
  }

  // Where this app actually talks to, after a chosen one that would not start fell back here.
  async runningLocation(): Promise<BackendLocation> {
    await this.decide()
    const { where } = this.access()
    if (!where) return { kind: 'local' }
    if (where.kind === 'wsl') return { kind: 'wsl', distro: where.distro }
    const consent = this.chosen.kind === 'ssh' && this.chosen.host === where.host
      ? this.chosen.allowSharedStorage === true
      : this.servers.find((server) => server.host === where.host)?.allowSharedStorage === true
    return { kind: 'ssh', host: where.host, ...(consent ? { allowSharedStorage: true } : {}) }
  }

  // A backend this app is not on, only to be watched: it is never installed or started here. Null
  // where there is nothing to watch yet, as inside WSL.
  watch(location: BackendLocation): WatchedBackend | null {
    return this.opener.watch(location)
  }

  // Lets go of the tunnel to a backend elsewhere; daemon and core run on wherever they are.
  stop(): void {
    this.sessions.stop(this.host)
  }
}
