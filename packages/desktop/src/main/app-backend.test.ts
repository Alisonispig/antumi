import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CoreEndpoint } from '@antumi/protocol'
import { writeCoreEndpoint } from '@antumi/protocol/node'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BackendLocation, BackendProblem, ConnectedHost, HostKey, HostStartup } from '../shared/backend-location'
import { AppBackend } from './app-backend'
import type { BrowserMachine } from './browser/browser-machine'
import type { HostSession, StartupReports } from './backend-sessions'

const dirs: string[] = []

async function backend(): Promise<AppBackend> {
  const dir = await mkdtemp(join(tmpdir(), 'antumi-backend-'))
  dirs.push(dir)
  return new AppBackend({
    locationFile: join(dir, 'backend.json'),
    serversFile: join(dir, 'backend-servers.json'),
    version: '0.0.0',
    packaged: false,
    platform: 'darwin',
    resources: dir,
    nodeCache: join(dir, 'node')
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('a kept server', () => {
  it('keeps its name when saved again without one, and loses it when emptied', async () => {
    const app = await backend()
    await app.setServerSaved({ host: 'dev@box', name: '生产机', saved: true })
    expect(app.serverName('dev@box')).toBe('生产机')
    await app.setServerSaved({ host: 'dev@box', saved: true })
    expect(app.serverName('dev@box')).toBe('生产机')
    await app.setServerSaved({ host: 'dev@box', name: '', saved: true })
    expect(app.serverName('dev@box')).toBeUndefined()
  })

  it('keeps the name while the server runs with shared storage', async () => {
    const app = await backend()
    await app.setServerSaved({ host: 'dev@box', name: '生产机', saved: true })
    await app.choose({ kind: 'ssh', host: 'dev@box', allowSharedStorage: true })
    expect(app.serverName('dev@box')).toBe('生产机')
  })
})

describe('local coreEndpoint stale PID filtering', () => {
  it('returns null when local core.json holds a dead PID and returns the endpoint when PID is alive', async () => {
    const home = await mkdtemp(join(tmpdir(), 'antumi-home-'))
    dirs.push(home)
    vi.stubEnv('ANTUMI_HOME', home)

    const proc = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
    if (proc.pid === undefined) throw new Error('child did not start')
    const deadPid = proc.pid
    await once(proc, 'exit')

    await writeCoreEndpoint({ port: 59999, token: 'stale', pid: deadPid, protocolVersion: 20 }, home)
    const app = await backend()
    expect(await app.sessions.endpoint('local')).toBeNull()

    await writeCoreEndpoint({ port: 60000, token: 'live', pid: process.pid, protocolVersion: 20 }, home)
    expect(await app.sessions.endpoint('local')).toMatchObject({ port: 60000, token: 'live', pid: process.pid })
  })
})

describe('the one host the app is on', () => {
  const endpointAt = (port: number): CoreEndpoint => ({ port, token: 't', pid: 1, protocolVersion: 1, version: '9.0.0' })
  const files = { read: async () => ({ kind: 'missing' as const }), isDirectory: async () => null, put: async () => ({ kind: 'too-large' as const }), editors: [], editorUrl: () => null }

  // The app with `chosen` in backend.json, this machine's backend and a server's both stood in for.
  async function app(chosen: BackendLocation, open?: () => Promise<HostSession | null>) {
    const dir = await mkdtemp(join(tmpdir(), 'antumi-backend-'))
    dirs.push(dir)
    await writeFile(join(dir, 'backend.json'), JSON.stringify(chosen))
    const ready: [HostKey, number][] = []
    const local = {
      where: null,
      start: vi.fn(async () => { ready.push(['local', 1]); return null }),
      restoreCore: vi.fn(async () => {}),
      endpoint: async () => endpointAt(1),
      replaceOldDaemon: vi.fn(async () => {}),
      setBrowserHost: () => {},
      stop: () => {},
      toBackendPath: (path: string) => path,
      fromBackendPath: (path: string) => path,
      dialogStart: () => undefined,
      files: () => null,
      socksPort: async () => null,
      coreVersion: () => null
    } satisfies HostSession
    let settle: (problem: BackendProblem | null) => void = () => {}
    const starting = new Promise<BackendProblem | null>((resolve) => { settle = resolve })
    const server = {
      where: { kind: 'ssh' as const, host: 'dev@box' },
      start: vi.fn(() => starting),
      endpoint: async () => endpointAt(2),
      replaceOldDaemon: vi.fn(async () => {}),
      setBrowserHost: vi.fn(),
      stop: vi.fn(),
      toBackendPath: () => null,
      fromBackendPath: () => null,
      dialogStart: () => undefined,
      files: () => files,
      socksPort: async () => 1080,
      coreVersion: () => '9.0.0'
    } satisfies HostSession
    const said: { reports: StartupReports | null } = { reports: null }
    const progress: HostStartup[] = []
    const announced: ConnectedHost[][] = []
    const backend = new AppBackend({
      locationFile: join(dir, 'backend.json'),
      serversFile: join(dir, 'backend-servers.json'),
      version: '1.0.0',
      packaged: false,
      platform: 'darwin',
      resources: dir,
      nodeCache: join(dir, 'node'),
      onCoreReady: (host, endpoint) => ready.push([host, endpoint.port]),
      onSshStartup: (startup) => progress.push(startup),
      onHostsChanged: (hosts) => announced.push(hosts)
    }, {
      local,
      open: open ?? (async (location, reports) => { said.reports = reports; return location.kind === 'ssh' ? server : null })
    })
    return { backend, local, server, settle, ready, said, progress, announced, dir }
  }

  it('is the chosen server once it runs, and this machine\'s backend is not started', async () => {
    const { backend, local, server, settle, ready, announced } = await app({ kind: 'ssh', host: 'dev@box', allowSharedStorage: true })
    await backend.setServerSaved({ host: 'dev@box', name: '生产机', saved: true })
    const start = backend.start()
    await vi.waitFor(() => expect(server.start).toHaveBeenCalled())
    // Listed as it is while the server still starts, and no host is one to ask of: not this machine either.
    const listed = { key: 'ssh:dev@box', location: { kind: 'ssh', host: 'dev@box', allowSharedStorage: true }, name: '生产机', problem: null }
    expect(await backend.hosts()).toMatchObject([{ ...listed, state: 'starting' }])
    expect([backend.connected('ssh:dev@box'), backend.connected('local')]).toEqual([null, null])
    let told = false
    const asked = backend.settled('ssh:dev@box').then((host) => { told = true; return host })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(told).toBe(false)

    settle(null)
    await start
    expect(await asked).toBe('ssh:dev@box')
    expect(ready).toEqual([['ssh:dev@box', 2]])
    const up = { ...listed, state: 'up', access: { where: { kind: 'ssh', host: 'dev@box' }, filesHere: false } }
    expect(announced).toEqual([[up]])
    expect(await backend.hosts()).toEqual([up])
    expect(backend.sessions.files('ssh:dev@box')).toBe(files)
    // Named, but not a host the app is on: this machine is one of those while it is on a server.
    for (const other of ['local', 'ssh:other', 'wsl:Ubuntu', '', null, 7]) {
      expect(backend.connected(other)).toBeNull()
      expect(await backend.settled(other)).toBeNull()
    }
    await backend.setServerSaved({ host: 'dev@box', name: '新名字', saved: true })
    expect(announced.at(-1)).toMatchObject([{ key: 'ssh:dev@box', name: '新名字' }])
    expect(await backend.currentHost()).toEqual({ host: 'ssh:dev@box', settled: true })
    // Only the server's core is let into the browser: this machine's must not find it as its own.
    const connect = vi.fn(async (_machine: BrowserMachine) => ({ port: 9, token: 'server' }))
    await backend.joinBrowser({ connect })
    expect(connect.mock.calls).toMatchObject([[{ host: 'ssh:dev@box', proxy: 'socks5://127.0.0.1:1080' }]])
    expect(server.setBrowserHost.mock.calls).toEqual([[{ port: 9, token: 'server' }]])
    expect(await backend.runningLocation()).toEqual({ kind: 'ssh', host: 'dev@box', allowSharedStorage: true })
    expect(await backend.state()).toMatchObject({ running: 'ssh', problem: null, newerBackend: '9.0.0' })
    await backend.replaceOldDaemon()
    expect(server.replaceOldDaemon).toHaveBeenCalledOnce()
    expect(local.start).not.toHaveBeenCalled()
    expect(local.restoreCore).not.toHaveBeenCalled()
    backend.stop()
    expect(server.stop).toHaveBeenCalledOnce()
  })

  it('falls back to this machine when the chosen server does not start, and keeps saying why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { backend, local, server, settle, ready, said, progress, announced } = await app({ kind: 'ssh', host: 'dev@box' })
    const problem = { kind: 'ssh-unreachable' as const, detail: 'no route' }
    const start = backend.start()
    await vi.waitFor(() => expect(server.start).toHaveBeenCalled())
    said.reports?.stage('dev@box', 'probe')
    said.reports?.problem(problem)
    settle(problem)
    await start
    expect(server.stop).toHaveBeenCalledOnce()
    expect(local.start).toHaveBeenCalledOnce()
    expect(ready).toEqual([['local', 1]])
    expect(announced).toEqual([[{ key: 'local', location: { kind: 'local' }, name: null, access: { where: null, filesHere: true }, state: 'up', problem: null }]])
    expect([await backend.settled('local'), await backend.settled('ssh:dev@box')]).toEqual(['local', null])
    const connect = vi.fn(async (_machine: BrowserMachine) => ({ port: 9, token: 'here' }))
    expect(await backend.currentHost()).toEqual({ host: 'local', settled: false })
    await backend.joinBrowser({ connect })
    expect(connect.mock.calls).toMatchObject([[{ host: 'local', proxy: null, mirror: null }]])
    expect(server.setBrowserHost).not.toHaveBeenCalled()
    expect(await backend.runningLocation()).toEqual({ kind: 'local' })
    expect(await backend.state()).toMatchObject({ running: 'local', chosen: { kind: 'ssh', host: 'dev@box' }, problem })
    expect(progress.at(-1)).toMatchObject({ host: 'ssh:dev@box', progress: { host: 'dev@box', failure: { problem, fellBack: true } } })
    expect(backend.sessions.sshStartups()).toEqual([progress.at(-1)])
    backend.sessions.restoreCore('local')
    await vi.waitFor(() => expect(local.restoreCore).toHaveBeenCalledOnce())

    // The next choice is for the next start: what went wrong with this one stays told.
    await backend.choose({ kind: 'local' })
    expect(await backend.state()).toMatchObject({ running: 'local', chosen: { kind: 'local' }, problem })
  })

  it('lets go of a server still connecting as the app quits, and starts nothing in its place', async () => {
    const { backend, local, server, settle, announced } = await app({ kind: 'ssh', host: 'dev@box' })
    const start = backend.start()
    await vi.waitFor(() => expect(server.start).toHaveBeenCalled())
    backend.stop()
    expect(server.stop).toHaveBeenCalledOnce()
    settle({ kind: 'ssh-unreachable', detail: 'closed' })
    await start
    expect(local.start).not.toHaveBeenCalled()
    expect(announced).toEqual([])
  })

  it('falls back to this machine when the server cannot even be opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { backend, local, announced } = await app({ kind: 'ssh', host: 'dev@box' }, async () => { throw new Error('no ssh') })
    await backend.start()
    expect(local.start).toHaveBeenCalledOnce()
    expect(announced).toMatchObject([[{ key: 'local', state: 'up' }]])
  })

  it('is this machine, with no problem, where the build cannot run a backend in the chosen distro', async () => {
    const { backend, local } = await app({ kind: 'wsl', distro: 'Ubuntu' })
    await backend.start()
    expect(local.start).toHaveBeenCalledOnce()
    expect(await backend.state()).toMatchObject({ running: 'local', chosen: { kind: 'wsl', distro: 'Ubuntu' }, problem: null })
  })
})
