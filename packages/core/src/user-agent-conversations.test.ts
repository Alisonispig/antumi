import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectRpc, type AcpAgentConfig, type AcpAgentInput, type ChatItem, type Conversation, type RpcConnection } from '@antumi/protocol'
import type { DaemonEvent, DaemonMethod, DaemonParams, DaemonResult } from '@antumi/protocol/node'
import { daemonSchemas } from '@antumi/protocol/node'
import { createSessionHost } from '../../daemon/src/session-host'
import { AcpAgentStore } from './acp-agents'
import { AttachmentStore } from './attachment-store'
import { ChatLog } from './chat-log'
import { ConversationService, type BeforeToolHook } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { DelegationDeliveryService, type DelegationEntry } from './delegation-delivery-service'
import { CredentialStore } from './credential-store'
import type { SessionHost } from './daemon-client'
import { forgetTestChats } from './fake-chat-agent'
import { until } from './fake-connection'
import { GitFavoriteStore } from './git-favorite-store'
import { memoryFixture } from './memory-fixtures'
import { MessageAdditions } from './message-additions'
import { ProjectRegistry } from './project-registry'
import { Rejection } from './rejection'
import { RoutineService } from './routine-service'
import { createRpcHandlers } from './rpc-handlers'
import { startRpcServer, type RpcServer } from './rpc-server'
import { ScheduleService } from './schedule-service'
import { SourceService } from './source-service'
import { TaskService } from './task-service'
import { TaskStore } from './task-store'
import { UnreadAgentFilter } from './unread-agent-filter'
import { UserQuestions } from './user-questions'
import { UsageLimitResumes } from './usage-limit-resume'
import { WireLog } from './wire-log'
import { WorktreeService } from './worktree-service'

// The user's own agents end to end: a client's RPC, core, the daemon's own session host and a real
// child process that speaks ACP.
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url))
const SECRET = 'sk-very-secret-1234'
const WAIT = 10_000
const TYPED = ' \n  look at @src/a.ts and /hello  \n\n\t'

type Frame = { id?: unknown; method?: string; params?: { sessionId?: string; cwd?: string; mcpServers?: unknown[]; additionalDirectories?: unknown[]; prompt?: { type: string; text?: string }[] }; result?: unknown }
type Logged = { event?: string; dir?: 'in' | 'out'; frame?: Frame; pid?: number; args?: string[]; env?: string[] }

// The daemon's session host in this process, answering as it does over its socket. PenguinHarness,
// standing for any agent of Antumi's own, is the fake one too. lost: a write with this in it finds
// the process gone.
function hostedDaemon(): SessionHost & { killAll(): void; lost: string | null } {
  const listeners = new Set<(event: DaemonEvent) => void>()
  const host = createSessionHost((event) => listeners.forEach((listener) => listener(event)))
  const hosted: ReturnType<typeof hostedDaemon> = {
    lost: null,
    async request<M extends DaemonMethod>(method: M, params: DaemonParams<M>): Promise<DaemonResult<M>> {
      if (method === 'write' && hosted.lost && JSON.stringify(params).includes(hosted.lost)) throw new Rejection('session-not-found')
      if ('agent' in params && params.agent === 'penguin') params = { ...params, command: process.execPath, args: [FAKE, `--log=${logOf('Builtin')}`, '--ask-mode'] }
      try {
        return daemonSchemas[method].result.parse(await host.handlers[method](daemonSchemas[method].params.parse(params)))
      } catch (error) {
        throw new Rejection(error instanceof Error ? error.message : String(error))
      }
    },
    onEvent(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    killAll: () => host.killAll()
  }
  return hosted
}

let dir: string
let project: string
let daemon: ReturnType<typeof hostedDaemon>
let core: Core
const cores: Core[] = []

// One run of core; a second on the same folder is a restart.
type Core = {
  service: ConversationService
  agents: AcpAgentStore
  server: RpcServer
  desktop: RpcConnection
  // What the memory plugin was handed to keep.
  remembered(): string[]
  // Everything any client was sent unasked.
  notes: string[]
  close(): Promise<void>
}

async function startCore(): Promise<Core> {
  const database = path.join(dir, 'core.db')
  const tasks = new TaskStore(database)
  const store = new ConversationStore(database)
  const projects = new ProjectRegistry(database)
  const attachments = new AttachmentStore(path.join(dir, 'attachments'))
  const credentials = new CredentialStore(path.join(dir, 'credentials.json'))
  await credentials.load()
  let server: RpcServer | undefined
  const wire = new WireLog(path.join(dir, 'sessions'), () => {})
  wire.setEnabled(true)
  const service = new ConversationService(store, daemon, path.join(dir, 'sessions'), (event) => {
    if (event.type === 'changed') server?.broadcast('conversations.changed', { conversation: event.conversation })
    else if (event.type === 'chatItems') server?.broadcast('conversations.chatItems', { conversationId: event.conversationId, items: event.items })
    else if (event.type === 'deleted') server?.broadcast('conversations.deleted', { id: event.id })
  }, projects, attachments, null, path.join(dir, 'worktrees'), wire)
  const agents = new AcpAgentStore(path.join(dir, 'acp-agents.json'), credentials, {
    used: (id) => store.usesAcpAgent(id),
    changed: (agent) => server?.broadcast('acpAgents.changed', { agent }),
    removed: (id) => service.stopAcpAgent(id)
  })
  await agents.load()
  store.nameAcpAgents((id) => agents.get(id)?.name ?? null)
  service.setAcpAgents(agents)
  // All that Antumi would put beside a user's words, on.
  service.setKnowledgeBase({ path: path.join(dir, 'KNOWLEDGE BASE'), write: true, kind: 'markdown' })
  service.setUserTodos(true)
  service.setUserBrowser(true)
  service.setAgentMemory({ prepare: async () => 'AGENT MEMORY', given: () => null, named() {}, changes: async () => null })
  service.setCodingRules({ prepareForStage: async () => 'CODING RULES', copySnapshot() {}, given: () => 'CODING RULES', dropConversation() {} })
  service.setUserMcpProvider(() => [{ name: 'mine', type: 'stdio', command: 'x', args: [] }])
  const additions = new MessageAdditions({ prepare: async () => ({ text: 'PLUGIN CONTEXT', references: [] }) })
  const { memory, remember } = memoryFixture({ conversation: (id) => service.get(id) })
  const stop = daemon.onEvent((event) => {
    if (event.event === 'data') service.handleData(event)
    else if (event.event === 'exit') service.handleExit(event.sessionId, event.exitCode)
    else service.handleStderr(event.sessionId, event.data)
  })
  const taskService = new TaskService(tasks, projects, path.join(dir, 'worktrees'), () => {}, attachments, service)
  taskService.setInvestigationTasks({ ref: (task) => task.id, check() {}, transfer: () => null, beforeDelete() {} })
  const worktrees = new WorktreeService(path.join(dir, 'worktrees'), taskService, () => {})
  const sources = new SourceService([], undefined!, undefined!, undefined!, taskService, tasks, attachments, undefined!)
  const usage = { list: () => [], refresh: async () => [] }
  const schedules = new ScheduleService(database, {
    tasks: { get: () => null, scheduleBlocker: () => null, start: async () => { throw Error('unexpected task') }, resumeChat: async () => { throw Error('unexpected task') } },
    conversations: service, usage, mode: () => 'acceptEdits', emit() {}, limitChanged() {},
    routines: { pass: async () => {}, get: () => null, pickAgent: () => 'codex', runChanged() {} }
  })
  const routines = new RoutineService(database, { schedules, conversations: service, usage, precheck: async () => ({ kind: 'passed' }), emit() {} })
  const favorites = new GitFavoriteStore(database)
  const none = undefined
  const handlers = createRpcHandlers(
    taskService, service, projects, favorites, daemon, undefined!, sources,
    { store: attachments, uploads: undefined! }, undefined!, worktrees, undefined!, undefined!,
    undefined!, new UsageLimitResumes(schedules, service, usage, () => {}), undefined!, undefined!, undefined!, undefined!, schedules, undefined!,
    routines, undefined!, wire, () => {},
    none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none, none,
    none, none, none, none, none, none, none, none, none, none, none, none, none, none,
    { additions, memory }, none, none, none, none, none, none, agents
  )
  server = await startRpcServer({ port: 0, token: 't', handlers, unread: new UnreadAgentFilter(() => store.acpConversations()) })
  const notes: string[] = []
  const desktop = await connectRpc(`ws://127.0.0.1:${server.port}/?token=t`)
  desktop.on('conversations.changed', (note) => { notes.push(JSON.stringify(note)) })
  desktop.on('conversations.chatItems', (note) => { notes.push(JSON.stringify(note)) })
  desktop.on('acpAgents.changed', (note) => { notes.push(JSON.stringify(note)) })
  const running = server
  const made: Core = {
    service, agents, server, desktop, notes,
    remembered: () => remember.mock.calls.map((call) => call[1].text),
    async close() {
      stop()
      desktop.close()
      await running.close()
      await schedules.stop()
      forgetTestChats(service)
      routines.stop()
      for (const each of [favorites, store, projects, tasks]) each.close()
    }
  }
  cores.push(made)
  return made
}

async function restart(): Promise<void> {
  await cores.splice(cores.indexOf(core), 1)[0]?.close()
  core = await startCore()
  await core.service.reconcile((await daemon.request('list', {})).sessions)
}

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-user-agents-')))
  project = path.join(dir, 'project')
  mkdirSync(project)
  mkdirSync(path.join(dir, 'KNOWLEDGE BASE'))
  daemon = hostedDaemon()
  core = await startCore()
})
afterEach(async () => {
  daemon.killAll()
  for (const each of cores.splice(0)) await each.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const logOf = (name: string) => path.join(dir, `${name}.log`)
function logged(name: string): Logged[] {
  return existsSync(logOf(name)) ? readFileSync(logOf(name), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
}
const starts = (name: string) => logged(name).filter((entry) => entry.event === 'start')
const sentTo = (name: string, method: string) => logged(name).flatMap((entry) => (entry.dir === 'in' && entry.frame?.method === method ? [entry.frame] : []))
const prompts = (name: string) => sentTo(name, 'session/prompt').map((frame) => frame.params?.prompt)
const promptText = (name: string) => prompts(name).map((blocks) => (blocks ?? []).map((block) => block.text ?? '').join(''))

function add(name: string, switches: string[] = [], changed: Partial<AcpAgentInput> = {}): Promise<AcpAgentConfig> {
  return core.desktop.call('acpAgents.save', {
    name, command: process.execPath, args: [FAKE, `--log=${logOf(name)}`, ...switches], env: [], messageOnly: false, ...changed
  })
}
const create = (agent: { id: string }, extra: { model?: string; projectPaths?: string[] } = {}) =>
  core.desktop.call('conversations.create', { agent: 'acp', acpAgent: agent.id, projectPaths: [project], ...extra })
const send = (id: string, text: string) => core.desktop.call('conversations.send', { id, text })
const items = async (id: string, client = core.desktop): Promise<ChatItem[]> => (await client.call('conversations.chatItems', { id })).items

async function eventually<T>(read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + WAIT
  for (;;) {
    const value = await read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('condition never held')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const replied = (id: string, text: string) => eventually(async () => {
  const all = await items(id)
  return all.some((item) => item.kind === 'assistant' && !item.streaming && item.text === text) && core.service.agentIdle(id) ? all : undefined
})
const approval = (id: string) => eventually(async () => (await items(id)).find((item) => item.kind === 'approval' && item.resolution === null))
const said = async (id: string) => (await items(id)).flatMap((item) => (item.kind === 'user' ? [item.text] : []))
const gone = (pid: number | undefined) => until(() => {
  try { process.kill(pid ?? 0, 0); return undefined } catch { return true }
}, WAIT)

// Each starts real processes.
vi.setConfig({ testTimeout: 30_000 })

describe('a conversation with an agent the user added', () => {
  it('starts it by its command, asks for its answers, and stops', async () => {
    const agent = await add('One', [], { env: [{ name: 'MY_TOKEN', value: SECRET }] })
    await expect(core.desktop.call('conversations.create', { agent: 'acp', projectPaths: [project] })).rejects.toMatchObject({ reason: 'acp-agent-unknown' })
    const made = await create(agent)
    expect(made).toMatchObject({ agent: 'acp', acpAgent: { id: agent.id, name: 'One' } })
    await send(made.id, 'hi')
    await eventually(async () => (await items(made.id)).some((item) => item.kind === 'assistant' && item.text.startsWith('echo: ') && item.text.includes('hi')) || undefined)
    expect(starts('One')[0]?.env).toContain('MY_TOKEN')
    expect(await said(made.id)).toEqual(['hiPLUGIN CONTEXT'])
    expect(await core.desktop.call('conversations.configuration', { id: made.id })).toMatchObject({ agent: 'acp', acpAgent: { id: agent.id } })

    for (const [decision, answer] of [['allow', 'allowed: '], ['deny', 'rejected: ']] as const) {
      await until(() => core.service.agentIdle(made.id) || undefined, WAIT)
      await send(made.id, `[approve] ${decision}`)
      const asked = await approval(made.id)
      if (asked.kind !== 'approval') throw new Error('no approval')
      // Nobody but the user answers.
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect((await approval(made.id)).id).toBe(asked.id)
      await core.desktop.call('conversations.respond', { id: made.id, requestId: asked.requestId, decision })
      await eventually(async () => (await items(made.id)).some((item) => item.kind === 'assistant' && item.text.startsWith(answer)) || undefined)
    }

    await until(() => core.service.agentIdle(made.id) || undefined, WAIT)
    await core.desktop.call('conversations.stop', { id: made.id })
    await gone(starts('One')[0]?.pid)
    expect(core.service.get(made.id).sessionId).toBeNull()
  })

  it.each([true, false])('leaves its approvals to the user, whatever a plugin would refuse (messageOnly: %s)', async (messageOnly) => {
    const ask = vi.fn<BeforeToolHook['ask']>(async () => ({ refusedBy: { plugin: 'acme.guard', name: 'Guard', text: 'No.' }, notes: [] }))
    const sending = vi.fn<BeforeToolHook['sending']>()
    core.service.setBeforeTool({ size: 1, kinds: () => ['command'], ask, sending })
    // The hook does refuse an agent of Antumi's own.
    const other = await core.desktop.call('conversations.create', { agent: 'penguin', projectPaths: [project] })
    await send(other.id, '[approve]')
    await eventually(async () => (await items(other.id)).some((item) => item.kind === 'approval' && item.resolution === 'denied') || undefined)
    expect(ask).toHaveBeenCalledTimes(1)
    ask.mockClear()
    sending.mockClear()

    const made = await create(await add('One', [], { messageOnly }))
    await send(made.id, '[approve]')
    const asked = await approval(made.id)
    if (asked.kind !== 'approval') throw new Error('no approval')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await approval(made.id)).toEqual(asked)
    expect(asked).not.toHaveProperty('refusedBy')
    expect(core.service.get(made.id).chat).toMatchObject({ turn: 'awaiting', request: { requestId: asked.requestId } })
    expect(prompts('One')).toHaveLength(1)

    await core.desktop.call('conversations.respond', { id: made.id, requestId: asked.requestId, decision: 'allow' })
    await eventually(async () => (await items(made.id)).some((item) => item.kind === 'assistant' && item.text.startsWith('allowed: ')) || undefined)
    await until(() => core.service.agentIdle(made.id) || undefined, WAIT)
    expect(prompts('One')).toHaveLength(1)
    expect(ask).not.toHaveBeenCalled()
    expect(sending).not.toHaveBeenCalled()
  })

  it('keeps two of them apart', async () => {
    const [one, two] = [await add('One', ['--models=a,b']), await add('Two', ['--models=c,d'])]
    const broken = await add('Broken', ['--fail-init=no such luck'])
    const [first, second] = [await create(one), await create(two)]
    await core.desktop.call('conversations.setOption', { id: first.id, option: 'model', value: 'b' })
    await Promise.all([send(first.id, 'to one'), send(second.id, 'to two')])
    const models = (id: string) => eventually(async () => {
      const state = (await items(id)).findLast((item) => item.kind === 'state')
      return state?.kind === 'state' && state.models.length ? { model: state.model, models: state.models.map((model) => model.id) } : undefined
    })
    expect(await models(first.id)).toEqual({ model: 'b', models: ['a', 'b'] })
    expect(await models(second.id)).toEqual({ model: 'c', models: ['c', 'd'] })
    await until(() => promptText('One').length && promptText('Two').length ? true : undefined, WAIT)
    expect(promptText('One').join()).not.toContain('to two')
    expect(promptText('Two').join()).not.toContain('to one')
    const listed = async (id: string) => (await core.desktop.call('conversations.chatCatalog', { agent: 'acp', acpAgent: id }))?.models.map((model) => model.id)
    expect(await listed(one.id)).toEqual(['a', 'b'])
    expect(await listed(two.id)).toEqual(['c', 'd'])

    await expect(create(broken)).rejects.toMatchObject({ reason: 'chat-start-failed' })
    expect(await listed(one.id)).toEqual(['a', 'b'])
    expect(core.service.get(first.id).sessionId).not.toBeNull()
  })

  it('goes on with its session where it can, on the command it has by then', async () => {
    const state = `--state=${path.join(dir, 'state.json')}`
    const agent = await add('One', ['--resume', state])
    const made = await create(agent)
    await send(made.id, 'before')
    await until(() => promptText('One').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    const session = sentTo('One', 'session/prompt')[0]?.params?.sessionId
    await add('One', ['--resume', state, '--name=changed'], { id: agent.id })
    // One already running keeps to what it was started with.
    expect(starts('One')).toHaveLength(1)
    await core.desktop.call('conversations.stop', { id: made.id })
    await core.desktop.call('conversations.continue', { id: made.id })
    await send(made.id, 'after')
    await until(() => promptText('One').length === 2 ? true : undefined, WAIT)
    expect(starts('One').map((entry) => entry.args?.includes('--name=changed'))).toEqual([false, true])
    expect(sentTo('One', 'session/resume')[0]?.params?.sessionId).toBe(session)
    expect(sentTo('One', 'session/prompt')[1]?.params?.sessionId).toBe(session)
  })

  it('stops it when it is removed, keeps the chat to read, and takes no more messages', async () => {
    const agent = await add('One', ['--resume'])
    const made = await create(agent)
    await send(made.id, 'hi')
    await until(() => promptText('One').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    await core.desktop.call('acpAgents.remove', { id: agent.id })
    await gone(starts('One')[0]?.pid)
    const refused = { reason: 'acp-agent-removed' }
    await expect(send(made.id, 'more')).rejects.toMatchObject(refused)
    await expect(core.desktop.call('conversations.continue', { id: made.id })).rejects.toMatchObject(refused)
    await expect(create(agent)).rejects.toMatchObject(refused)
    expect(await said(made.id)).toEqual(['hiPLUGIN CONTEXT'])
    expect(await core.desktop.call('acpAgents.list', {})).toMatchObject([{ id: agent.id, name: 'One', removedAt: expect.any(Number) }])
    await restart()
    await expect(send(made.id, 'more')).rejects.toMatchObject(refused)
    expect(core.service.get(made.id).acpAgent).toMatchObject({ id: agent.id, name: 'One' })
    expect(await said(made.id)).toEqual(['hiPLUGIN CONTEXT'])
    expect(starts('One')).toHaveLength(1)
    // The last conversation gone, nothing is left to name it.
    await core.desktop.call('conversations.delete', { id: made.id })
    await expect(core.desktop.call('conversations.get', { id: made.id })).rejects.toThrow()
  })

  it('takes back the one still running when core restarts', async () => {
    const agent = await add('One')
    const made = await create(agent)
    await send(made.id, 'hi')
    await until(() => promptText('One').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    await restart()
    await send(made.id, 'again')
    await until(() => promptText('One').length === 2 ? true : undefined, WAIT)
    expect(starts('One')).toHaveLength(1)
  })
})

describe('an agent that gets the user\'s words alone', () => {
  const plain = [{ type: 'text', text: TYPED }]
  const opened = () => [...sentTo('Plain', 'session/new'), ...sentTo('Plain', 'session/resume'), ...sentTo('Plain', 'session/load')]
  function nothingElse(): void {
    for (const frame of opened()) {
      expect(frame.params?.mcpServers).toEqual([])
      expect(frame.params).not.toHaveProperty('additionalDirectories')
    }
    expect(JSON.stringify(logged('Plain').filter((entry) => entry.dir === 'in'))).not.toMatch(/CODING RULES|KNOWLEDGE BASE|AGENT MEMORY|PLUGIN CONTEXT/)
  }

  it('sends each message as typed, first, queued, sent again and after a branch switch', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project, stdio: 'ignore' })
    git('init', '-b', 'main')
    git('commit', '--allow-empty', '-m', 'first')
    git('branch', 'other')
    const agent = await add('Plain', [], { messageOnly: true })
    const second = path.join(dir, 'second')
    mkdirSync(second)
    const made = await create(agent, { projectPaths: [project, second] })
    await send(made.id, TYPED)
    await replied(made.id, `echo: ${TYPED}`)
    expect(prompts('Plain')).toEqual([plain])

    await core.desktop.call('conversations.switchBranch', { id: made.id, project, ref: 'refs/heads/other' })
    await send(made.id, TYPED)
    await until(() => prompts('Plain').length === 2 && core.service.agentIdle(made.id) ? true : undefined, WAIT)

    await send(made.id, '[approve]')
    const asked = await approval(made.id)
    if (asked.kind !== 'approval') throw new Error('no approval')
    await core.desktop.call('conversations.send', { id: made.id, text: TYPED, queue: true })
    await core.desktop.call('conversations.respond', { id: made.id, requestId: asked.requestId, decision: 'allow' })
    await until(() => prompts('Plain').length === 4 ? true : undefined, WAIT)
    expect(prompts('Plain')).toEqual([plain, plain, [{ type: 'text', text: '[approve]' }], plain])
    expect(await said(made.id)).toEqual([TYPED, TYPED, '[approve]', TYPED])
    nothingElse()
  })

  it.each([['can resume', ['--resume']], ['can load', ['--load']], ['can do neither', []]])('says nothing of its own where the agent %s', async (_name, switches) => {
    const agent = await add('Plain', [...switches, `--state=${path.join(dir, 'state.json')}`], { messageOnly: true })
    const made = await create(agent)
    await send(made.id, 'first')
    await replied(made.id, 'echo: first')
    await core.desktop.call('conversations.stop', { id: made.id })
    await core.desktop.call('conversations.continue', { id: made.id })
    await send(made.id, TYPED)
    await replied(made.id, `echo: ${TYPED}`)
    expect(prompts('Plain')).toEqual([[{ type: 'text', text: 'first' }], plain])
    nothingElse()
    // The user is told, the agent is not.
    const told = (await items(made.id)).some((item) => item.kind === 'notice' && item.text.includes('看不到之前的对话'))
    expect(told).toBe(switches.length === 0)
  })

  it.each([true, false])('goes on after it was put away and taken out again (messageOnly: %s)', async (messageOnly) => {
    const agent = await add('Plain', ['--resume', `--state=${path.join(dir, 'state.json')}`], { messageOnly })
    const made = await create(agent)
    await send(made.id, 'first')
    await until(() => promptText('Plain').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    await core.desktop.call('conversations.setArchived', { id: made.id, archived: true })
    await gone(starts('Plain')[0]?.pid)
    await expect(send(made.id, 'x')).rejects.toMatchObject({ reason: 'conversation-archived' })
    await core.desktop.call('conversations.setArchived', { id: made.id, archived: false })
    await core.desktop.call('conversations.continue', { id: made.id })
    await send(made.id, TYPED)
    await until(() => promptText('Plain').length === 2 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    const [before, after] = sentTo('Plain', 'session/prompt')
    expect(after?.params?.sessionId).toBe(before?.params?.sessionId)
    expect(sentTo('Plain', 'session/resume')).toHaveLength(1)
    if (!messageOnly) return expect(promptText('Plain')[1]).toContain(TYPED.trim())
    expect(prompts('Plain')).toEqual([[{ type: 'text', text: 'first' }], plain])
    nothingElse()
  })

  // An edit goes in a fork, as the client makes it: its session cannot be cut.
  async function edited(messageOnly: boolean) {
    const agent = await add('Plain', ['--resume'], { messageOnly })
    const made = await create(agent)
    for (const [index, text] of ['the tulips', 'second'].entries()) {
      await send(made.id, text)
      await until(() => promptText('Plain').length === index + 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    }
    const stageId = core.service.stages(made.id).at(-1)?.id ?? ''
    const [first, second] = (await items(made.id)).flatMap((item) => (item.kind === 'user' ? [{ id: made.id, stageId, itemId: item.id }] : []))
    if (!first || !second) throw new Error('no messages')
    for (const point of [first, second]) {
      await expect(core.desktop.call('conversations.rewind', { ...point, text: TYPED })).rejects.toMatchObject({ reason: 'rewind-unsupported' })
    }
    expect(await core.desktop.call('conversations.rewindCheck', first)).toMatchObject({ inPlace: false, forkHandoff: false })
    expect(await core.desktop.call('conversations.rewindCheck', second)).toMatchObject({ inPlace: false, forkHandoff: true })
    return { first, second }
  }

  it('is not given the chat before an edited message, and gets an edited first one as typed', async () => {
    const { first, second } = await edited(true)
    const before = logged('Plain').length
    await expect(core.desktop.call('conversations.fork', second)).rejects.toMatchObject({ reason: 'acp-agent-message-only' })
    expect(await core.desktop.call('conversations.list', {})).toHaveLength(1)
    expect(logged('Plain')).toHaveLength(before)

    const fork = await core.desktop.call('conversations.fork', first)
    await send(fork.id, TYPED)
    await until(() => prompts('Plain').length === 3 ? true : undefined, WAIT)
    expect(prompts('Plain')[2]).toEqual(plain)
    expect(JSON.stringify(logged('Plain').slice(before).filter((entry) => entry.dir === 'in'))).not.toMatch(/tulips|second|handoffs/)
    nothingElse()
  })

  it('is given the chat before an edited message where it takes one', async () => {
    const { second } = await edited(false)
    const fork = await core.desktop.call('conversations.fork', second)
    expect(fork.acpAgent).toEqual({ id: expect.any(String), name: 'Plain' })
    await until(() => promptText('Plain').length === 3 && core.service.agentIdle(fork.id) ? true : undefined, WAIT)
    const handoffs = path.join(dir, 'sessions', fork.id, 'handoffs')
    const [file, ...more] = readdirSync(handoffs)
    if (!file || more.length) throw new Error('not one handoff')
    expect(promptText('Plain')[2]).toContain(path.join(handoffs, file))
    expect(readFileSync(path.join(handoffs, file), 'utf8')).toContain('the tulips')
    await send(fork.id, 'edited')
    await until(() => promptText('Plain').length === 4 ? true : undefined, WAIT)
    expect(promptText('Plain')[3]).toContain('edited')
  })

  it('is the only one to get them: the memory plugin is handed none', async () => {
    const [only, other] = [await create(await add('Plain', [], { messageOnly: true })), await create(await add('One'))]
    // The edit itself is not what is asked about, and such an agent takes none in place.
    vi.spyOn(core.service, 'rewind').mockResolvedValue({ files: null })
    const edit = (id: string, text: string) => core.desktop.call('conversations.rewind', { id, stageId: crypto.randomUUID(), itemId: 'i', text })
    await send(only.id, 'for the agent')
    await edit(only.id, 'edited for the agent')
    await send(other.id, 'for anyone')
    await edit(other.id, 'edited for anyone')
    await until(() => core.remembered().length === 2 || undefined, WAIT)
    expect(core.remembered()).toEqual(['for anyone', 'edited for anyone'])
    expect(promptText('Plain')).toEqual(['for the agent'])
  })

  it('cannot be handed a chat', async () => {
    const [one, only] = [await add('One'), await add('Plain', [], { messageOnly: true })]
    const made = await create(one)
    await expect(core.desktop.call('conversations.handoff', { id: made.id, agent: 'acp', acpAgent: only.id, note: 'x', stopRunning: true }))
      .rejects.toMatchObject({ reason: 'acp-agent-message-only' })
    expect(core.service.get(made.id).acpAgent?.id).toBe(one.id)
    expect(starts('Plain')).toHaveLength(0)
  })

  it('is handed a chat where it takes one, and hands its own on', async () => {
    const [one, two] = [await add('One'), await add('Two')]
    const made = await create(one)
    await send(made.id, 'remember the tulips')
    await until(() => promptText('One').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
    await core.desktop.call('conversations.handoff', { id: made.id, agent: 'acp', acpAgent: two.id, note: 'go on', stopRunning: true })
    expect(core.service.get(made.id).acpAgent).toEqual({ id: two.id, name: 'Two' })
    await until(() => promptText('Two').length === 1 ? true : undefined, WAIT)
    expect(promptText('Two')[0]).toContain('go on')
    const handoffs = path.join(dir, 'sessions', made.id, 'handoffs')
    expect(readdirSync(handoffs).map((file) => readFileSync(path.join(handoffs, file), 'utf8')).join()).toContain('remember the tulips')
    await gone(starts('One')[0]?.pid)
  })

  // Whether it gets the user's words alone, as the settings switch it.
  const only = (agent: AcpAgentConfig, messageOnly: boolean) => add(agent.name, [], { id: agent.id, messageOnly })
  const kill = async (id: string, name: string) => {
    process.kill(starts(name).at(-1)?.pid ?? 0, 'SIGKILL')
    await until(() => core.service.get(id).sessionId === null || undefined, WAIT)
  }
  const waiting = async (id: string) => {
    const state = (await items(id)).findLast((item) => item.kind === 'state')
    return state?.kind === 'state' ? state.queue : []
  }
  // Its turn over, whatever is held behind it.
  const wait = (id: string, name: string, count: number) => until(() => promptText(name).length === count && core.service.get(id).chat?.turn === 'idle' ? true : undefined, WAIT)
  // A chat of an agent of Antumi's own, given to the user's while it takes one.
  async function handedOver(id: string): Promise<AcpAgentConfig> {
    const agent = await add('Plain')
    await core.desktop.call('conversations.handoff', { id, agent: 'acp', acpAgent: agent.id, note: 'go on', stopRunning: true })
    await wait(id, 'Plain', 1)
    return agent
  }
  const UNSURE = { reason: 'acp-agent-words-unsure' }

  it('is not sent what waited for an agent before it, which stays waiting', async () => {
    const made = await core.desktop.call('conversations.create', { agent: 'penguin', projectPaths: [project] })
    await send(made.id, '[slow]')
    await until(() => promptText('Builtin').length || undefined, WAIT)
    await core.desktop.call('conversations.send', { id: made.id, text: 'waited', queue: true })
    await kill(made.id, 'Builtin')
    const agent = await handedOver(made.id)
    await only(agent, true)
    const [held] = await waiting(made.id)
    if (!held) throw new Error('nothing waits')
    await expect(core.desktop.call('conversations.sendQueued', { id: made.id, ref: held.ref, now: true })).rejects.toMatchObject(UNSURE)
    await core.desktop.call('conversations.sendQueued', { id: made.id, ref: held.ref })
    expect(await waiting(made.id)).toMatchObject([{ ref: held.ref, text: held.text, held: true }])
    expect(promptText('Plain')).toHaveLength(1)
    // Its own go on as ever.
    await send(made.id, TYPED)
    await wait(made.id, 'Plain', 2)
    expect(prompts('Plain')[1]).toEqual(plain)
    await only(agent, false)
    await core.desktop.call('conversations.sendQueued', { id: made.id, ref: held.ref })
    await wait(made.id, 'Plain', 3)
    expect(promptText('Plain')[2]).toContain('waited')
  })

  it.each([['had nothing added', true], ['had something added', false]])('gets its own that waited as typed, where they %s', async (_name, messageOnly) => {
    const agent = await add('Plain', [], { messageOnly })
    const made = await create(agent)
    await send(made.id, '[slow]')
    await until(() => promptText('Plain').length || undefined, WAIT)
    await core.desktop.call('conversations.send', { id: made.id, text: 'waited', queue: true })
    await kill(made.id, 'Plain')
    await core.desktop.call('conversations.continue', { id: made.id })
    await only(agent, true)
    const sent = promptText('Plain').length
    await core.desktop.call('conversations.sendQueued', { id: made.id })
    await wait(made.id, 'Plain', sent + 1)
    expect(promptText('Plain').at(-1)).toBe('waited')
    expect(await waiting(made.id)).toEqual([])
  })

  const retry = async (id: string) => {
    const point = (await items(id)).flatMap((item) => (item.kind === 'notice' && item.action?.kind === 'retryTurn' ? [{ id, stageId: item.stageId, itemId: item.id }] : []))[0]
    if (!point) throw new Error('nothing to retry')
    return core.desktop.call('conversations.retryTurn', point)
  }

  it('is not sent again what never reached an agent before it, nor started for that', async () => {
    const made = await core.desktop.call('conversations.create', { agent: 'penguin', projectPaths: [project] })
    daemon.lost = 'never arrived'
    await expect(send(made.id, 'never arrived')).rejects.toThrow()
    daemon.lost = null
    const agent = await handedOver(made.id)
    await only(agent, true)
    await expect(retry(made.id)).rejects.toMatchObject(UNSURE)
    expect(starts('Plain')).toHaveLength(1)
    expect(promptText('Plain')).toHaveLength(1)
    await only(agent, false)
    await retry(made.id)
    await until(() => promptText('Plain').some((text) => text.includes('never arrived')) || undefined, WAIT)
  })

  it('is sent again its own that never reached it, as typed', async () => {
    const made = await create(await add('Plain', [], { messageOnly: true }))
    daemon.lost = 'hello'
    await expect(send(made.id, TYPED)).rejects.toThrow()
    daemon.lost = null
    await retry(made.id)
    await until(() => prompts('Plain').length || undefined, WAIT)
    expect(prompts('Plain')).toEqual([plain])
  })

  it('has the user\'s part of a handoff kept apart from what the memory store added', async () => {
    const [one, two] = [await add('One'), await add('Two')]
    const made = await create(one)
    const remembered = vi.spyOn(MessageAdditions.prototype, 'remembered').mockReturnValue(Promise.resolve({ text: 'REMEMBERED', references: [] }))
    try { await core.desktop.call('conversations.handoff', { id: made.id, agent: 'acp', acpAgent: two.id, note: 'go on', stopRunning: true }) }
    finally { remembered.mockRestore() }
    await wait(made.id, 'Two', 1)
    expect(promptText('Two')[0]).toContain('go onREMEMBERED')
    const stage = core.service.stages(made.id).at(-1)?.id ?? ''
    expect(ChatLog.of(path.join(dir, 'sessions'), made.id, stage).read().records.filter((record) => record.dir === 'written')).toMatchObject([{ text: 'go on' }])
  })

  it('is not sent the answer to a question an agent before it left', async () => {
    const questions = new UserQuestions(path.join(dir, 'core.db'), {
      chats: core.service, ready: async ({ id }) => { if (!core.service.get(id).sessionId) await core.service.continue(id, undefined, undefined, false, true) }
    })
    core.service.setUserQuestions(questions)
    vi.spyOn(core.service, 'mayAskUser').mockReturnValue(true)
    try {
      const made = await core.desktop.call('conversations.create', { agent: 'penguin', projectPaths: [project] })
      await send(made.id, 'hi')
      await wait(made.id, 'Builtin', 1)
      const ask = () => {
        questions.ask(made.id, { questions: [{ question: 'Which branch?', options: [{ label: 'main' }, { label: 'beta' }] }] })
        const card = questions.cards(made.id)[0]
        if (!card) throw new Error('no question')
        return { requestId: card.requestId, answer: { decision: 'allow' as const, answers: { [card.questions[0]?.id ?? '']: ['main'] } } }
      }
      const { requestId, answer } = ask()
      const agent = await handedOver(made.id)
      await only(agent, true)
      expect(() => questions.respond(made.id, requestId, answer)).toThrow(expect.objectContaining(UNSURE))
      expect(questions.isOpen(made.id, requestId)).toBe(true)

      // Answered while it still took one, but not there yet as that changed.
      await only(agent, false)
      questions.respond(made.id, requestId, answer)
      await only(agent, true)
      questions.tick()
      await new Promise((resolve) => setTimeout(resolve, 100))
      const early = promptText('Plain').length
      await only(agent, false)
      questions.tick()
      await until(() => promptText('Plain').some((text) => text.includes('Which branch?')) || undefined, WAIT)
      expect(early).toBe(1)
    } finally { await questions.stop() }
  })

  it('closes the question an agent before it left as the user writes instead, and is never told of one put aside', async () => {
    const questions = new UserQuestions(path.join(dir, 'core.db'), { chats: core.service, ready: async () => {} })
    core.service.setUserQuestions(questions)
    vi.spyOn(core.service, 'mayAskUser').mockReturnValue(true)
    try {
      const made = await core.desktop.call('conversations.create', { agent: 'penguin', projectPaths: [project] })
      await send(made.id, 'hi')
      await wait(made.id, 'Builtin', 1)
      const ask = (question: string) => {
        questions.ask(made.id, { questions: [{ question, options: [{ label: 'main' }, { label: 'beta' }] }] })
        return questions.cards(made.id)[0]?.requestId ?? ''
      }
      const aside = ask('Put aside?')
      questions.respond(made.id, aside, { decision: 'deny' })
      const left = ask('Which branch?')
      const agent = await add('Plain')
      // Handed over without the note of the one put aside having gone anywhere.
      await core.desktop.call('conversations.handoff', { id: made.id, agent: 'acp', acpAgent: agent.id, note: 'go on', stopRunning: true })
      await wait(made.id, 'Plain', 1)
      expect(questions.isOpen(made.id, left)).toBe(true)
      expect(questions.dismissed(made.id)).not.toBeNull()

      await only(agent, true)
      await send(made.id, TYPED)
      await wait(made.id, 'Plain', 2)
      expect(prompts('Plain')[1]).toEqual(plain)
      expect(questions.isOpen(made.id, left)).toBe(false)
      expect(core.service.get(made.id).userQuestion).toBeUndefined()
      expect((await items(made.id)).find((item) => item.kind === 'question' && item.requestId === left)).toMatchObject({ resolution: 'cancelled' })

      await only(agent, false)
      await send(made.id, 'afterwards')
      await wait(made.id, 'Plain', 3)
      expect(promptText('Plain')[2]).toContain('afterwards')
      expect(promptText('Plain').join()).not.toMatch(/Put aside\?|Which branch\?/)
    } finally { await questions.stop() }
  })

  it('still trims what goes to any other', async () => {
    const made = await create(await add('One'))
    await send(made.id, TYPED)
    await until(() => promptText('One').length === 1 ? true : undefined, WAIT)
    expect(await said(made.id)).toEqual([`${TYPED.trim()}PLUGIN CONTEXT`])
    expect(promptText('One')[0]?.endsWith(`${TYPED.trim()}PLUGIN CONTEXT`)).toBe(true)
    // What the others above were spared is on.
    expect(JSON.stringify(logged('One').filter((entry) => entry.dir === 'in'))).toMatch(/CODING RULES/)
  })
})

describe('what is told of such an agent', () => {
  // Everything under the test's home but the store that is private to core and what the agent wrote itself.
  function kept(folder: string): string {
    return readdirSync(folder, { withFileTypes: true }).map((entry) => {
      const file = path.join(folder, entry.name)
      return entry.isDirectory() ? kept(file) : entry.name === 'credentials.json' || file === logOf('Leaky') ? '' : readFileSync(file, 'latin1')
    }).join('\n')
  }

  it('never has a variable\'s value, whatever the agent prints', async () => {
    const leaky = await add('Leaky', ['--stderr-env=MY_TOKEN', '--exit=1'], { env: [{ name: 'MY_TOKEN', value: SECRET }] })
    const failure = await create(leaky).then(() => null, (error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect(String(failure)).not.toContain(SECRET)
    const failed = (await core.desktop.call('conversations.list', {}))[0]
    if (!failed) throw new Error('no conversation')
    const report = await core.desktop.call('conversations.startReport', { id: failed.id })
    expect(report?.text).toBeTruthy()
    // Once it runs: what it prints then, and a message with the value refused by nobody.
    await add('Leaky', ['--stderr-env=MY_TOKEN'], { id: leaky.id, env: [{ name: 'MY_TOKEN' }] })
    const made = await create(leaky)
    await send(made.id, '[crash]')
    await until(() => core.service.get(made.id).sessionId === null ? true : undefined, WAIT)
    const answers = JSON.stringify([report, await items(made.id), await items(failed.id), await core.desktop.call('conversations.list', {}), await core.desktop.call('acpAgents.list', {}), core.notes])
    expect(answers).not.toContain(SECRET)
    expect(kept(dir)).not.toContain(SECRET)
  })

  it('has nothing of its command for a phone', async () => {
    const agent = await add('One', ['--private-arg'], { env: [{ name: 'MY_TOKEN', value: SECRET }] })
    const lost = await add('Lost', [], { command: '/no/such/private-command' })
    const made = await create(agent)
    const phone = await connectRpc(`ws://127.0.0.1:${core.server.port}/?token=t`)
    const side = [...core.server.connections].at(-1)
    if (!side) throw new Error('no connection')
    side.mobile = { deviceId: 'phone', access: 'operate' }
    const heard: string[] = []
    phone.on('conversations.changed', (note) => { heard.push(JSON.stringify(note)) })
    phone.on('acpAgents.changed', (note) => { heard.push(JSON.stringify(note)) })
    try {
      await phone.call('conversations.send', { id: made.id, text: 'from a phone' })
      await until(() => promptText('One').length === 1 && core.service.agentIdle(made.id) ? true : undefined, WAIT)
      const failure = await phone.call('conversations.create', { agent: 'acp', acpAgent: lost.id, projectPaths: [] }).then(() => null, (error: unknown) => error)
      expect(failure).toMatchObject({ reason: 'acp-agent-command-missing' })
      expect(String(failure)).toContain('找不到「Lost」的启动命令，请在电脑的设置里检查')
      await add('One', ['--private-arg'], { id: agent.id, env: [{ name: 'MY_TOKEN' }] })
      await until(() => heard.some((note) => note.includes('"status"')) || undefined, WAIT)
      const seen = JSON.stringify([
        await phone.call('acpAgents.list', {}), await phone.call('conversations.list', {}), await phone.call('conversations.get', { id: made.id }),
        await items(made.id, phone), String(failure), heard
      ])
      expect(seen).not.toMatch(/MY_TOKEN|private-arg|private-command|fake-acp-agent/)
      expect(seen).not.toContain(SECRET)
      await expect(phone.call('acpAgents.config', { id: agent.id })).rejects.toMatchObject({ reason: 'mobile-not-allowed' })
    } finally {
      phone.close()
    }
  })

  it('is kept from a client that cannot read it, whose lists still come', async () => {
    const made = await create(await add('One'))
    const old = await connectRpc(`ws://127.0.0.1:${core.server.port}/?token=t`, undefined)
    // One from before the kind: it says what it reads, and does not name it.
    const side = [...core.server.connections].at(-1)
    if (!side) throw new Error('no connection')
    side.reads = new Set(['agent-codex'])
    const heard: Conversation[] = []
    old.on('conversations.changed', ({ conversation }) => { heard.push(conversation) })
    try {
      expect(await old.call('conversations.list', {})).toEqual([])
      expect(await core.desktop.call('conversations.list', {})).toHaveLength(1)
      const refused = { reason: 'agent-client-unsupported' }
      await expect(old.call('conversations.get', { id: made.id })).rejects.toMatchObject(refused)
      await expect(old.call('conversations.stages', { id: made.id })).rejects.toMatchObject(refused)
      await expect(old.call('conversations.send', { id: made.id, text: 'x' })).rejects.toMatchObject(refused)
      await core.desktop.call('conversations.stop', { id: made.id })
      await until(() => core.notes.some((note) => note.includes('"sessionId":null')) || undefined, WAIT)
      await old.call('conversations.list', {})
      expect(heard).toEqual([])
    } finally {
      old.close()
    }
  })
})

describe('where such an agent may not go', () => {
  it('refuses a conversation that is not the user\'s own', async () => {
    const { id: acpAgent } = await add('One')
    const refused = { reason: 'agent-user-defined' }
    const starting = [{ parentId: crypto.randomUUID() }, { readOnly: true }, { plugin: 'x' }, { investigation: { source: { provider: 'p', instance: 'i', key: 'k', name: 'n', url: 'https://example.com' }, title: 't' } }]
    for (const start of starting) await expect(core.service.create('acp', [project], false, { acpAgent, ...start })).rejects.toMatchObject(refused)
    await expect(core.service.create('acp', [project], false, { acpAgent }, { id: crypto.randomUUID(), title: 'routine' })).rejects.toMatchObject(refused)
    await expect(core.desktop.call('tasks.create', { title: 't', agent: 'acp', repos: [] })).rejects.toMatchObject(refused)
    expect(starts('One')).toHaveLength(0)
  })

  it('is refused by everything a client could give it to', async () => {
    const made = await create(await add('One'))
    const refused = { reason: 'agent-user-defined' }
    await expect(core.desktop.call('agentProfiles.save', { name: 'n', agent: 'acp' })).rejects.toMatchObject(refused)
    await expect(core.desktop.call('schedules.create', { target: { kind: 'conversation', conversationId: made.id, text: 'x' }, notBefore: null })).rejects.toMatchObject(refused)
    const member = { name: 'n', agent: 'acp' as const }
    await expect(core.desktop.call('discussions.create', { topic: 't', projectPaths: [], members: [member, { ...member, name: 'm' }], chair: 0 })).rejects.toMatchObject(refused)
    expect(prompts('One')).toHaveLength(0)
  })

  it('is not started for what is not the user\'s: a plugin\'s or an issue\'s message, a delegation\'s result', async () => {
    const made = await create(await add('One'))
    await core.desktop.call('conversations.stop', { id: made.id })
    await gone(starts('One')[0]?.pid)
    const refused = { reason: 'agent-user-defined' }
    // What a plugin's message and an issue's comments go through.
    await expect(core.service.continue(made.id)).rejects.toMatchObject(refused)
    await expect(core.service.resumeDelegation(made.id)).rejects.toMatchObject(refused)

    const pending: DelegationEntry[] = [{ source: 'agent', key: crypto.randomUUID(), version: 1, body: { result: 'done' } }]
    const delivery = new DelegationDeliveryService(path.join(dir, 'core.db'), core.service)
    delivery.register({ name: 'agent', parents: () => [made.id], pending: () => pending, acknowledge() {}, active: () => false, writing: () => false })
    try {
      delivery.tick()
      await until(() => delivery.status(made.id) ?? undefined, WAIT)
      expect(delivery.status(made.id)).toMatchObject({ state: 'paused', reason: 'agent-user-defined' })
    } finally { await delivery.close() }
    expect(starts('One')).toHaveLength(1)

    await core.desktop.call('conversations.continue', { id: made.id })
    await send(made.id, 'hi')
    await until(() => promptText('One').length || undefined, WAIT)
    expect(starts('One')).toHaveLength(2)
  })

  it('has no helper, and no other conversation sends to it', async () => {
    const made = await create(await add('One'))
    await expect(core.desktop.call('conversations.create', { agent: 'codex', projectPaths: [], helperOf: made.id })).rejects.toThrow()
    await expect(core.service.send(made.id, 'from a routine', [], false, false, undefined, undefined, false)).rejects.toMatchObject({ reason: 'agent-user-defined' })
    expect(prompts('One')).toHaveLength(0)
  })
})
