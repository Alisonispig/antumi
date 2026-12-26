import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { connectRpc, type AcpAgent, type AcpAgentInput } from '@antumi/protocol'
import { OutputTail, withoutValues } from './acp-agent-output'
import { probeAcpAgent } from './acp-agent-probe'
import { AcpAgentStore } from './acp-agents'
import { AttachmentStore } from './attachment-store'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { CredentialStore } from './credential-store'
import { fakeChatDaemon } from './fake-chat-agent'
import { until } from './fake-connection'
import { ProjectRegistry } from './project-registry'
import { createRpcHandlers } from './rpc-handlers'
import { startRpcServer } from './rpc-server'
import { SourceService } from './source-service'
import { TaskService } from './task-service'
import { TaskStore } from './task-store'
import { WorktreeService } from './worktree-service'

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url))
const SECRET = 'sk-very-secret-1234'
const OTHER = 'another-secret-5678'

function png(width: number, height: number, bytes = 64): string {
  const data = Buffer.alloc(bytes)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(data)
  data.write('IHDR', 12, 'latin1')
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  return `data:image/png;base64,${data.toString('base64')}`
}

let dir: string
let file: string
let credentials: CredentialStore
let store: AcpAgentStore
let changes: AcpAgent[]
const used = new Set<string>()
const input = (changed: Partial<AcpAgentInput> = {}): AcpAgentInput => ({
  name: 'Mine', command: process.execPath, args: [FAKE, '--private-arg'], env: [{ name: 'MY_TOKEN', value: SECRET }], messageOnly: false, ...changed
})
async function open(): Promise<AcpAgentStore> {
  credentials = new CredentialStore(path.join(dir, 'credentials.json'))
  await credentials.load()
  const opened = new AcpAgentStore(file, credentials, { used: (id) => used.has(id), changed: (agent) => changes.push(agent) })
  await opened.load()
  return opened
}

beforeEach(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-acp-agents-'))
  file = path.join(dir, 'acp-agents.json')
  changes = []
  used.clear()
  store = await open()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('AcpAgentStore', () => {
  it('writes nothing until there is one', () => {
    expect(store.all()).toEqual([])
    expect(existsSync(file)).toBe(false)
  })

  it('keeps, replaces and clears variables, naming them only to the form', async () => {
    const made = await store.save(input({ env: [{ name: 'MY_TOKEN', value: SECRET }, { name: 'B', value: OTHER }], icon: png(64, 64) }))
    expect(made).toMatchObject({ name: 'Mine', command: process.execPath, env: ['MY_TOKEN', 'B'], modes: ['ask'], status: 'ready', removedAt: null, icon: png(64, 64) })
    expect(store.launch(made.id)).toEqual({ name: 'Mine', command: process.execPath, args: [FAKE, '--private-arg'], env: { MY_TOKEN: SECRET, B: OTHER } })

    // Values left out stay, and a variable left out goes; the icon left out stays too.
    const edited = await store.save(input({ id: made.id, name: 'Renamed', env: [{ name: 'MY_TOKEN' }] }))
    expect(edited).toMatchObject({ id: made.id, name: 'Renamed', env: ['MY_TOKEN'], icon: png(64, 64), createdAt: made.createdAt })
    expect(store.launch(made.id).env).toEqual({ MY_TOKEN: SECRET })
    await store.save(input({ id: made.id, env: [{ name: 'MY_TOKEN', value: OTHER }], icon: null }))
    expect(store.launch(made.id).env).toEqual({ MY_TOKEN: OTHER })
    expect(store.get(made.id)?.icon).toBeNull()
    expect(credentials.instances('acp-agent')).toHaveLength(1)
    await expect(store.save(input({ id: made.id, env: [{ name: 'NEW' }] }))).rejects.toMatchObject({ reason: 'acp-agent-env-missing' })
    await store.save(input({ id: made.id, env: [] }))
    expect(store.launch(made.id).env).toEqual({})
    expect(credentials.instances('acp-agent')).toEqual([])
    expect(changes).toHaveLength(4)
    expect(JSON.stringify([changes, readFileSync(file, 'utf8')])).not.toMatch(new RegExp(`${SECRET}|${OTHER}|MY_TOKEN`))
  })

  it('refuses what could not run, or runs differently in each folder', async () => {
    await expect(store.save(input({ command: './agent' }))).rejects.toMatchObject({ reason: 'acp-agent-command-relative' })
    await expect(store.save(input({ env: [{ name: 'A', value: '1' }, { name: 'A', value: '2' }] }))).rejects.toMatchObject({ reason: 'acp-agent-env-duplicate' })
    await expect(store.save(input({ id: '11111111-1111-4111-8111-111111111111' }))).rejects.toMatchObject({ reason: 'acp-agent-unknown' })
    expect((await store.save(input({ command: 'no-such-command-here' }))).status).toBe('missing')
  })

  it('leaves the name and icon of a removed one while a conversation names it', async () => {
    const [kept, dropped] = [await store.save(input({ icon: png(32, 32) })), await store.save(input({ name: 'Other' }))]
    used.add(kept.id)
    await store.remove(kept.id)
    await store.remove(dropped.id)
    expect(changes.slice(-2)).toEqual([expect.objectContaining({ id: kept.id, removedAt: expect.any(Number) }), expect.objectContaining({ id: dropped.id, removedAt: expect.any(Number) })])
    expect(store.all()).toEqual([expect.objectContaining({ id: kept.id, name: 'Mine', icon: png(32, 32), status: 'missing', removedAt: expect.any(Number) })])
    expect(credentials.instances('acp-agent')).toEqual([])
    expect(readFileSync(file, 'utf8')).not.toContain('--private-arg')
    for (const act of [() => store.launch(kept.id), () => store.config(kept.id)]) expect(act).toThrow(expect.objectContaining({ reason: 'acp-agent-removed' }))
    await expect(store.save(input({ id: kept.id }))).rejects.toMatchObject({ reason: 'acp-agent-removed' })

    store = await open()
    expect(store.get(kept.id)?.name).toBe('Mine')
    used.clear()
    store = await open()
    expect(store.all()).toEqual([])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, agents: [] })
  })

  it('reads them back after a restart, dropping variables nothing names', async () => {
    const made = await store.save(input())
    await credentials.set('acp-agent', 'stray.1', { kind: 'env', payload: { A: '1' }, account: null, updatedAt: 1 })
    store = await open()
    expect(store.config(made.id)).toEqual(made)
    expect(store.launch(made.id).env).toEqual({ MY_TOKEN: SECRET })
    expect(credentials.instances('acp-agent')).toEqual([`${made.id}.1`])
    await credentials.delete('acp-agent', `${made.id}.1`)
    expect(() => store.launch(made.id)).toThrow(expect.objectContaining({ reason: 'acp-agent-env-missing' }))
  })

  it('never writes over a file it could not read, nor drops the variables it may name', async () => {
    await store.save(input())
    writeFileSync(file, '{ "version": 1, "agents": [{ "id": ')
    store = await open()
    expect(store.all()).toEqual([])
    await expect(store.save(input())).rejects.toMatchObject({ reason: 'acp-agents-unreadable' })
    expect(readFileSync(file, 'utf8')).toBe('{ "version": 1, "agents": [{ "id": ')
    expect(credentials.instances('acp-agent')).toHaveLength(1)
  })

  it('takes a small PNG as an icon and says what is wrong with anything else', async () => {
    const bad = [png(1025, 10), png(0, 10), png(10, 10, 17 * 1024), png(10, 10, 32), 'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,PHN2Zy8+', 'data:image/png;base64,***=', 'https://example.com/a.png']
    for (const icon of bad) await expect(store.save(input({ icon })), icon.slice(0, 40)).rejects.toMatchObject({ reason: 'acp-agent-icon-invalid' })
    expect((await store.save(input({ icon: png(1024, 1024, 16 * 1024) }))).icon).not.toBeNull()
  })
})

describe('testing a connection', () => {
  const env = { MY_TOKEN: SECRET, FLAG: '1' }
  const probe = (args: string[], timeoutMs = 20_000) => probeAcpAgent({ command: process.execPath, args: [FAKE, ...args], env }, timeoutMs)
  const entries = (log: string) => readFileSync(log, 'utf8').trim().split('\n').map((line): { event?: string; pid?: number; cwd?: string; env?: string[]; frame?: { method?: string } } => JSON.parse(line))
  const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

  it('says who answered, opening no session, in a folder that goes with it', async () => {
    const log = path.join(dir, 'log')
    expect(await probe([`--log=${log}`, '--name=Echo', '--version=2.1', '--resume', '--images'])).toEqual({ ok: true, name: 'Echo', version: '2.1', canResume: true, images: true })
    expect(await probe([])).toEqual({ ok: true, name: 'fake-acp', version: '1.0.0', canResume: false, images: false })
    const [start, ...rest] = entries(log)
    expect(start?.env).toContain('MY_TOKEN')
    expect(existsSync(String(start?.cwd))).toBe(false)
    expect(rest.flatMap((entry) => entry.frame?.method ?? [])).toEqual(['initialize'])
  })

  it('tells a missing command, an exit, silence and a program that is not an agent apart', async () => {
    expect(await probeAcpAgent({ command: 'no-such-command-here', args: [], env })).toEqual({ ok: false, reason: 'not-found', detail: null })
    expect(await probe(['--exit=7', '--stderr-env=MY_TOKEN', '--stderr=no config'])).toEqual({ ok: false, reason: 'exited', exitCode: 7, detail: 'no config\nvalue: •••' })
    expect(await probe(['--silent', '--stderr-env=MY_TOKEN'], 1500)).toEqual({ ok: false, reason: 'timeout', detail: 'value: •••' })
    expect(await probe(['--not-acp'], 1500)).toMatchObject({ ok: false, reason: 'not-acp', detail: expect.stringContaining('not an agent') })
    expect(await probe([`--fail-init=bad key ${SECRET}`])).toEqual({ ok: false, reason: 'failed', detail: 'bad key •••' })
    expect(await probe(['--protocol=9'])).toMatchObject({ ok: false, reason: 'failed', detail: 'ACP protocolVersion 9' })
  })

  it.skipIf(process.platform === 'win32')('ends all it started, however it holds on', async () => {
    const log = path.join(dir, 'log')
    expect(await probe([`--log=${log}`, '--child', '--stop-hard'])).toMatchObject({ ok: true })
    const pids = entries(log).flatMap((entry) => entry.pid ?? [])
    expect(pids).toHaveLength(2)
    await until(() => pids.some(alive) ? undefined : true)
    expect(await probe([`--log=${log}`, '--child', '--exit=1'])).toMatchObject({ ok: false, reason: 'exited', exitCode: 1 })
    const child = entries(log).findLast((entry) => entry.event === 'child')?.pid ?? 0
    await until(() => alive(child) ? undefined : true)
  })

  it('uses the saved values of what the form leaves out', async () => {
    const made = await store.save(input())
    const args = [FAKE, '--exit=1', '--stderr-env=MY_TOKEN']
    expect(await store.test({ id: made.id, command: process.execPath, args, env: [{ name: 'MY_TOKEN' }] })).toMatchObject({ reason: 'exited', detail: 'value: •••' })
    await expect(store.test({ command: process.execPath, args, env: [{ name: 'MY_TOKEN' }] })).rejects.toMatchObject({ reason: 'acp-agent-env-missing' })
  })
})

describe('what an agent printed, as it is shown', () => {
  it('takes a value out however it is written, and a short one only beside its name', () => {
    const env = { TOKEN: 'a"b/c d', LINES: 'first line\nsecond line', FLAG: '1' }
    expect(withoutValues('x a"b/c d a\\"b/c d a%22b%2Fc%20d second line', env)).toBe('x ••• ••• ••• •••')
    expect(withoutValues('exit code 1, FLAG=1 "FLAG": "1" FLAG=12', env)).toBe('exit code 1, FLAG=••• "FLAG": "•••" FLAG=12')
    expect(withoutValues('\u001b[31mred\u001b[0m\n', env)).toBe('red')
    expect(withoutValues(' \n', env)).toBeNull()
  })

  it('cuts to the end without leaving part of a value there', () => {
    const value = Array.from({ length: 30_000 }, (_, index) => String.fromCharCode(97 + (index * 7 + Math.floor(index / 26)) % 26)).join('')
    const tail = new OutputTail({ TOKEN: value })
    tail.add('x'.repeat(100))
    tail.add(value)
    tail.add(` ${'y'.repeat(17_000)}`.slice(0, 16_500))
    tail.add(' end')
    expect(tail.detail()).toMatch(/^…y+ end$/)
    const near = new OutputTail({ TOKEN: value })
    near.add(value)
    near.add('z'.repeat(16 * 1024 + 10_000))
    near.add(' end')
    expect(near.detail()).not.toContain(value.slice(-20))
  })
})

describe('acpAgents over RPC', () => {
  it('hands out no value anywhere, and a phone the list alone', async () => {
    let server: Awaited<ReturnType<typeof startRpcServer>> | undefined
    const rpcStore = new AcpAgentStore(path.join(dir, 'rpc.json'), credentials, { used: () => true, changed: (agent) => server?.broadcast('acpAgents.changed', { agent }) })
    await rpcStore.load()
    const dbFile = path.join(dir, 'core.db')
    const tasks = new TaskStore(dbFile)
    const conversationsStore = new ConversationStore(dbFile)
    const projects = new ProjectRegistry(dbFile)
    const attachments = new AttachmentStore(path.join(dir, 'attachments'))
    const conversations = new ConversationService(conversationsStore, fakeChatDaemon(), path.join(dir, 'sessions'), () => {}, projects, attachments)
    const taskService = new TaskService(tasks, projects, path.join(dir, 'worktrees'), () => {}, attachments, conversations)
    const worktrees = new WorktreeService(path.join(dir, 'worktrees'), taskService, () => {})
    const sources = new SourceService([], undefined!, undefined!, undefined!, taskService, tasks, attachments, undefined!)
    const handlers = createRpcHandlers(
      taskService, conversations, projects, undefined!, undefined!, undefined!, sources,
      { store: attachments, uploads: undefined! }, undefined!, worktrees, undefined!, undefined!,
      undefined!, undefined!, undefined!, undefined!, undefined!, undefined!, undefined!, undefined!,
      undefined!, undefined!, undefined!, () => {},
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined,
      rpcStore
    )
    server = await startRpcServer({ port: 0, token: 't', handlers })
    const seen: string[] = []
    const connect = async () => {
      const client = await connectRpc(`ws://127.0.0.1:${server?.port}/?token=t`)
      client.on('acpAgents.changed', (note) => { seen.push(JSON.stringify(note)) })
      return client
    }
    const desktop = await connect()
    const phone = await connect()
    const phoneSide = [...server.connections].at(-1)
    if (!phoneSide) throw new Error('no connection')
    phoneSide.mobile = { deviceId: 'phone', access: 'operate' }
    try {
      expect(desktop.features).toContain('acp-agents')
      const saved = await desktop.call('acpAgents.save', input())
      const answers = [saved, await desktop.call('acpAgents.config', { id: saved.id }), await desktop.call('acpAgents.list', {}), await phone.call('acpAgents.list', {}),
        await desktop.call('acpAgents.test', { id: saved.id, command: process.execPath, args: [FAKE, '--exit=1', '--stderr-env=MY_TOKEN'], env: [{ name: 'MY_TOKEN' }] })]
      const refused = { reason: 'mobile-not-allowed' }
      await expect(phone.call('acpAgents.config', { id: saved.id })).rejects.toMatchObject(refused)
      await expect(phone.call('acpAgents.save', input())).rejects.toMatchObject(refused)
      await expect(phone.call('acpAgents.remove', { id: saved.id })).rejects.toMatchObject(refused)
      await expect(phone.call('acpAgents.test', { command: 'x', args: [], env: [] })).rejects.toMatchObject(refused)
      await desktop.call('acpAgents.remove', { id: saved.id })
      await until(() => seen.length === 4 ? true : undefined)
      expect(JSON.stringify([answers, seen])).not.toContain(SECRET)
      // What a phone is sent has nothing of how it is run.
      expect(JSON.stringify([answers[3], seen])).not.toMatch(/MY_TOKEN|private-arg|command|args|env/)
    } finally {
      desktop.close()
      phone.close()
      await server.close()
      conversationsStore.close()
      projects.close()
      tasks.close()
    }
  })
})
