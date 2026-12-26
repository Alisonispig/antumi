import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation } from '@antumi/protocol'
import { HIDE_ALL, launchMask, maskedValue, WholeLines } from './acp-agent-output'
import { ChatSettingsStore } from './chat-settings'
import { DanmakuService } from './danmaku-service'
import { fakeConnection } from './fake-connection'
import { PromptEnhancer } from './prompt-enhancer'
import { QuickRequests } from './quick-request'
import { EMPTY_BASELINE } from './small-model-store'
import { UnreadAgentFilter } from './unread-agent-filter'
import { latestTaskAgent, namesUserDefined } from './user-defined-agent'

const REFUSED = { reason: 'agent-user-defined' }

describe('namesUserDefined', () => {
  it('finds one wherever an agent goes, and nothing in other fields', () => {
    expect(namesUserDefined({ agent: 'acp' })).toBe(true)
    expect(namesUserDefined({ target: { members: [{ agent: 'claude' }, { agent: 'acp' }] } })).toBe(true)
    expect(namesUserDefined({ agents: ['claude', 'acp'] })).toBe(true)
    expect(namesUserDefined({ agent: 'claude', title: 'acp', text: 'agent acp', tags: ['acp'] })).toBe(false)
    expect(namesUserDefined(null)).toBe(false)
  })
})

describe('latestTaskAgent', () => {
  const chat = (agent: Conversation['agent'], createdAt: number) => Conversation.parse({
    id: crypto.randomUUID(), title: agent, titleLocked: false, agent, workspacePath: '/w', projectPaths: [], managedWorkspace: false, sessionId: null, createdAt, updatedAt: createdAt
  })

  it('goes past the user\'s own to the latest one a task can take', () => {
    const chats = [chat('claude', 1), chat('codex', 2), chat('acp', 3)]
    expect(latestTaskAgent([], chats)).toBe('codex')
    expect(latestTaskAgent([{ agent: 'gemini', createdAt: 2.5 }], chats)).toBe('gemini')
    expect(latestTaskAgent([], [chat('acp', 3)])).toBeNull()
  })
})

describe('what asks an agent for something of its own', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-user-defined-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('starts none of the user\'s own for a quick request', async () => {
    const run = vi.fn(async () => '')
    await expect(new QuickRequests({ catalog: async () => null, run }).ask('acp', 'a title')).rejects.toMatchObject(REFUSED)
    expect(run).not.toHaveBeenCalled()
  })

  it('has another improve a prompt, or refuses', async () => {
    const ask = vi.fn(async () => ({ text: 'better', model: null }))
    const enhancer = new PromptEnhancer({ ask }, { get: () => ({ agent: 'acp', modelProvider: null }), latestMessages: () => [], costBaseline: () => EMPTY_BASELINE, quickProviderFor: () => undefined })
    await expect(enhancer.enhance({ text: 'x', agents: [{ agent: 'acp' }] })).rejects.toMatchObject(REFUSED)
    expect(ask).not.toHaveBeenCalled()
  })

  it('leaves what they do out of the danmaku', async () => {
    const ask = vi.fn(async () => ({ text: '[{"t":"hi","v":"chatter","s":0}]', model: null }))
    const danmaku = new DanmakuService({
      quick: { ask, modelFor: async () => ({ model: 'haiku', label: 'Haiku' }) }, routes: { resolve: () => ({ agent: 'claude', source: 'auto' }), agents: () => ['claude'] },
      corpus: { append: vi.fn(async () => ({ added: 1, total: 1 })), inspect: vi.fn(), clear: vi.fn() }, smallModels: { endedOfKind: () => [] }
    })
    const own = { mode: 'task' as const, title: 'private title', agent: 'acp' as const, recentDone: [], currentAction: 'x', elapsedSec: 1, eventKind: 'progress' as const }
    const asked = { tone: 'roast' as const, locale: 'zh-CN' as const, count: 6, hourlyLimit: 20 }
    await expect(danmaku.generate({ ...asked, snapshots: [own] })).rejects.toMatchObject(REFUSED)
    await danmaku.generate({ ...asked, snapshots: [own, { ...own, agent: 'claude', title: 'shared title' }] })
    expect(JSON.stringify(ask.mock.calls)).toContain('shared title')
    expect(JSON.stringify(ask.mock.calls)).not.toContain('private title')
  })

  it('keeps no default model or title model for them', async () => {
    const store = new ChatSettingsStore(path.join(dir, 'settings.json'), () => {})
    await store.load()
    await expect((async () => store.update({ agentDefaultModels: { acp: { model: 'x' } } }))()).rejects.toMatchObject(REFUSED)
  })
})

describe('launchMask', () => {
  const mask = launchMask({ command: '/opt/tools/my-agent', args: ['--key=abcdef', '-y'], env: { MY_TOKEN: 'sk-secret-value', PIN: '42' } })

  it('hides the values everywhere, and the whole launch from what a phone may see', () => {
    expect(mask.secrets('MY_TOKEN is sk-secret-value, PIN=42 of 42 at /opt/tools/my-agent')).toBe('MY_TOKEN is •••, PIN=••• of 42 at /opt/tools/my-agent')
    const shown = mask.launch('my-agent -y --key=abcdef: MY_TOKEN sk-secret-value refused abcdef; try-yes')
    expect(shown).not.toMatch(/my-agent|abcdef|MY_TOKEN|sk-secret| -y/)
    expect(shown).toContain('try-yes')
    expect(maskedValue({ a: ['sk-secret-value', 1, null] }, mask.secrets)).toEqual({ a: ['•••', 1, null] })
    expect(HIDE_ALL.secrets('anything')).toBe('•••')
  })

  it('finds a value cut between two chunks', () => {
    const lines = new WholeLines()
    expect(mask.secrets(lines.add('token sk-sec') + lines.add('ret-value\nnext'))).toBe('token •••\n')
  })
})

describe('UnreadAgentFilter', () => {
  const HIDDEN = 'c0ffee00-0000-4000-8000-000000000001'
  const filter = new UnreadAgentFilter(() => new Set([HIDDEN]))
  const client = (reads?: readonly string[]) => ({ ...fakeConnection(), ...(reads ? { reads: new Set(reads) } : {}) })
  const answer = (reads: readonly string[] | undefined, value: unknown) => filter.response(client(reads), JSON.stringify(value), value)

  it('takes the rows of such agents out of lists and records, however deep', () => {
    const value = { days: [{ agent: 'claude', n: 1 }, { agent: 'acp', n: 2 }], byAgent: { claude: 1, acp: 2 }, agents: ['claude', 'acp'], unread: { [HIDDEN]: 1, other: 2 }, ids: [HIDDEN, 'other'], hits: [{ conversationId: HIDDEN }, { conversationId: 'other' }] }
    expect(answer(['agent-codex'], value)).toEqual({ days: [{ agent: 'claude', n: 1 }], byAgent: { claude: 1 }, agents: ['claude'], unread: { other: 2 }, ids: ['other'], hits: [{ conversationId: 'other' }] })
    expect(answer(['agent-acp'], value)).toBe(value)
    // One of core's own, which says nothing of what it reads.
    expect(answer(undefined, value)).toBe(value)
  })

  it('refuses one asked for by itself, and sends nothing of it unasked', () => {
    const old = client(['agent-codex'])
    const note = { conversation: { id: HIDDEN, agent: 'acp' } }
    expect(() => filter.checkRequest(old, { id: HIDDEN })).toThrow(expect.objectContaining({ reason: 'agent-client-unsupported' }))
    expect(() => filter.response(old, JSON.stringify(note), note)).toThrow(expect.objectContaining({ reason: 'agent-client-unsupported' }))
    expect(filter.notification(old, JSON.stringify(note), note)).toBeNull()
    expect(filter.notification(old, '{"id":"other"}', { id: 'other' })).toEqual({ params: { id: 'other' } })
  })
})
