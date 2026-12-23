import { connectRpc, coreUrl, type CoreEndpoint } from '@antumi/protocol'
import { hostKey, type BackendAccess, type BackendLocation, type BackendProblem, type HostKey, type HostStartup, type RemoteBackend, type SshBackendProblem, type SshStartupProgress, type SshStartupStage } from '../shared/backend-location'
import { backendAccess, type BackendElsewhere, type BackendFiles } from './linux-backend/backend-elsewhere'
import type { BrowserEntry, BrowserMachine } from './browser/browser-machine'
import { SshStartup } from './ssh/ssh-startup'

// The backends this app is connected to, one per host: this machine's, a WSL distro's, a server's.
// Each has its own session, start and problem, and none waits for another. Which hosts there should
// be is the caller's to say.

// A host's backend as it is reached from here: one elsewhere, or this machine's own.
export type HostSession = Omit<BackendElsewhere, 'where'> & {
  // Null for this machine.
  readonly where: RemoteBackend | null
  // Brings back a core that went away, for a session whose endpoint() does not do that itself.
  restoreCore?(): Promise<void>
}

// What a session on a server says while it starts.
export type StartupReports = {
  stage(host: string, stage: SshStartupStage): void
  problem(problem: SshBackendProblem): void
  tunnelError(detail: string | null): void
}

export type BackendSessionsParts = {
  // This machine's backend, there from the first: its paths and files need no connection.
  local: HostSession
  // The session for a host elsewhere, not started; null where this app cannot run a backend there.
  open(location: BackendLocation, reports: StartupReports): Promise<HostSession | null>
  // Core on a host elsewhere answered for the first time. This machine's session tells of its own.
  onCoreReady?(host: HostKey, endpoint: CoreEndpoint): void
  onSshStartup?(host: HostKey, progress: SshStartupProgress): void
  // Asks a core which machine it is on; tests answer for it.
  hostId?(endpoint: CoreEndpoint): Promise<string | null>
}

// Null from a core too old to say.
async function askHostId(endpoint: CoreEndpoint): Promise<string | null> {
  const rpc = await connectRpc(coreUrl(endpoint))
  rpc.close()
  return rpc.hostId ?? null
}

type HostEntry = {
  session: HostSession | null
  // Whether it has started once; a session that did brings its backend back by itself.
  up: boolean
  stopped: boolean
  problem: BackendProblem | null
  connecting: Promise<BackendProblem | null> | null
  started: Promise<BackendProblem | null> | null
  startup: SshStartup
  restoring: Promise<void> | null
  restoreChecked: number
}

const RESTORE_CHECK_MS = 5_000

export class BackendSessions {
  private readonly entries = new Map<HostKey, HostEntry>()

  constructor(private readonly parts: BackendSessionsParts) {
    // This machine's core is found by its file, whether or not this app started it.
    this.entries.set('local', { ...this.newEntry('local'), session: parts.local, up: true, connecting: Promise.resolve(null) })
  }

  private newEntry(host: HostKey): HostEntry {
    const entry: HostEntry = {
      session: null,
      up: false,
      stopped: false,
      problem: null,
      connecting: null,
      started: null,
      // A session let go of may still have something to say, about a host since started anew.
      startup: new SshStartup((progress) => { if (!entry.stopped) this.parts.onSshStartup?.(host, progress) }),
      restoring: null,
      restoreChecked: 0
    }
    return entry
  }

  private entryFor(host: HostKey): HostEntry {
    const known = this.entries.get(host)
    if (known && !known.stopped) return known
    const entry = this.newEntry(host)
    this.entries.set(host, entry)
    return entry
  }

  // Installs and starts the backend of a host elsewhere, once, and joins it: null once core answers,
  // or where this app cannot run one there, which connected() tells apart. This machine's needs no
  // joining; start() is what launches it. One that failed is tried again after stop().
  connect(location: BackendLocation): Promise<BackendProblem | null> {
    const entry = this.entryFor(hostKey(location))
    entry.connecting ??= this.join(entry, location)
    return entry.connecting
  }

  private async join(entry: HostEntry, location: BackendLocation): Promise<BackendProblem | null> {
    const session = await this.parts.open(location, {
      stage: (host, stage) => entry.startup.stage(host, stage),
      problem: (problem) => entry.startup.failed(problem, !entry.up),
      tunnelError: (detail) => entry.startup.tunnelError(detail)
    })
    // Stopped while it opened: nothing is installed or started for a host no longer wanted.
    if (!session || entry.stopped) return null
    entry.session = session
    const problem = await session.start()
    if (entry.stopped) return null
    if (!problem) {
      entry.up = true
      return null
    }
    entry.problem = problem
    entry.session = null
    console.error(`[antumi] the backend at ${JSON.stringify(location)} did not start: ${JSON.stringify(problem)}`)
    session.stop()
    return problem
  }

  // Connects to a host and tells of its core, once; for this machine, launches daemon and core.
  start(location: BackendLocation): Promise<BackendProblem | null> {
    const host = hostKey(location)
    const entry = this.entryFor(host)
    entry.started ??= host === 'local' ? this.parts.local.start() : this.connect(location).then(async (problem) => {
      const endpoint = entry.up ? await entry.session?.endpoint().catch(() => null) : null
      if (endpoint) this.parts.onCoreReady?.(host, endpoint)
      return problem
    })
    return entry.started
  }

  connected(host: HostKey): boolean {
    const entry = this.entries.get(host)
    return entry !== undefined && entry.up && !entry.stopped
  }

  problem(host: HostKey): BackendProblem | null {
    return this.entries.get(host)?.problem ?? null
  }

  // Available while the host is still starting, for a window that opens midway.
  sshStartup(host: HostKey): SshStartupProgress | null {
    return this.entries.get(host)?.startup.progress() ?? null
  }

  // Every host's that has begun, one that failed too: the window says why it is not on it.
  sshStartups(): HostStartup[] {
    return [...this.entries].flatMap(([host, entry]) => {
      const progress = entry.startup.progress()
      return progress ? [{ host, progress }] : []
    })
  }

  // Asked anew each time: core has another port and token after a restart. A host that is starting
  // answers once it has.
  async endpoint(host: HostKey): Promise<CoreEndpoint | null> {
    const entry = this.entries.get(host)
    await entry?.connecting?.catch(() => null)
    if (!entry?.up || !entry.session) return null
    const endpoint = await entry.session.endpoint()
    if (endpoint) entry.startup.connecting()
    return endpoint
  }

  // Asked while a window looks for core, which it does only without one. Not before the host's own
  // start, and at most every few seconds however many windows retry.
  restoreCore(host: HostKey): void {
    const entry = this.entries.get(host)
    if (!entry?.started || !entry.session?.restoreCore || entry.restoring || Date.now() - entry.restoreChecked < RESTORE_CHECK_MS) return
    entry.restoring = entry.started
      .then(() => entry.session?.restoreCore?.())
      .catch((error: unknown) => console.error('[antumi] core was not started again', error))
      .finally(() => {
        entry.restoring = null
        entry.restoreChecked = Date.now()
      })
  }

  async replaceOldDaemon(host: HostKey): Promise<void> {
    await this.entries.get(host)?.session?.replaceOldDaemon()
  }

  // Where core on that host finds the built-in browser; for a host that is connected.
  setBrowserHost(host: HostKey, browser: BrowserEntry | null): void {
    this.entries.get(host)?.session?.setBrowserHost(browser)
  }

  // Lets that host's core use the built-in browser, its tabs going out through its machine and
  // their downloads put there, and tells it where to find it. This machine's core reads the host
  // file, which the browser writes; for a host that is connected.
  async joinBrowser(host: HostKey, browser: { connect(machine: BrowserMachine): Promise<BrowserEntry> }): Promise<void> {
    const port = await this.socksPort(host).catch(() => null)
    const entry = await browser.connect({
      host,
      hostId: () => this.hostId(host),
      proxy: port === null ? null : `socks5://127.0.0.1:${port}`,
      // The files asked for at each download: the host may have been let go of and started again.
      mirror: this.files(host) ? async (local) => {
        const put = await this.files(host)?.put(local, 'downloads')
        return put?.kind === 'ok' ? put.path : null
      } : null
    })
    this.setBrowserHost(host, entry)
  }

  private async hostId(host: HostKey): Promise<string | null> {
    try {
      const endpoint = await this.endpoint(host)
      return endpoint ? await (this.parts.hostId ?? askHostId)(endpoint) : null
    } catch (error) {
      console.error(`[antumi] the core at ${host} did not say which machine it is on`, error)
      return null
    }
  }

  // Null for a host with no session, as are the answers below.
  access(host: HostKey): BackendAccess | null {
    const session = this.entries.get(host)?.session
    return session ? backendAccess(session) : null
  }

  // A path chosen on this machine as that host's core names it; null for one it cannot reach.
  toBackendPath(host: HostKey, path: string): string | null {
    return this.entries.get(host)?.session?.toBackendPath(path) ?? null
  }

  // A path that host's core named as this machine opens it; null for one with no spelling here.
  fromBackendPath(host: HostKey, path: string): string | null {
    return this.entries.get(host)?.session?.fromBackendPath(path) ?? null
  }

  dialogStart(host: HostKey): string | undefined {
    return this.entries.get(host)?.session?.dialogStart()
  }

  files(host: HostKey): BackendFiles | null {
    return this.entries.get(host)?.session?.files() ?? null
  }

  async socksPort(host: HostKey): Promise<number | null> {
    return (await this.entries.get(host)?.session?.socksPort()) ?? null
  }

  coreVersion(host: HostKey): string | null {
    return this.entries.get(host)?.session?.coreVersion() ?? null
  }

  // Lets go of the tunnel to a host elsewhere; its daemon and core run on, and starting it again
  // opens a new session. There is nothing to let go of on this machine.
  stop(host: HostKey): void {
    const entry = this.entries.get(host)
    if (!entry || host === 'local') return
    entry.stopped = true
    entry.session?.stop()
  }

  // One still connecting too, which would otherwise go on to install and start a backend.
  stopAll(): void {
    for (const host of this.entries.keys()) this.stop(host)
  }
}
