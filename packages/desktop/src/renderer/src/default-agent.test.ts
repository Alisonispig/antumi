import { beforeEach, describe, expect, it } from 'vitest'
import { AGENT_KINDS, Conversation, Task, type AcpAgent } from '@antumi/protocol'
import { useWindow } from './window-store'
import { defaultAgent, defaultConversationAgent } from './default-agent'
import { TEST_HOST, testCore } from './test-host'
import { useHostPreferences } from './host-preferences'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const chat = (n: number, agent: 'claude' | 'codex' | 'cursor', createdAt: number, patch: object = {}) => Conversation.parse({
  id: id(n), title: '会话', titleLocked: false, agent, workspacePath: '/w', projectPaths: [], managedWorkspace: false,
  sessionId: null, createdAt, updatedAt: createdAt, ...patch
})
const task = (key: string, agent: 'claude' | 'codex' | 'cursor' | null, createdAt: number) => Task.parse({
  id: key, title: key, details: '', status: 'pending', repos: [], dependsOn: [], agent, createdAt, updatedAt: createdAt
})

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  useHostPreferences.of(TEST_HOST).setState({ disabledAgents: [] })
})

describe('defaultAgent', () => {
  it('takes the agent of the latest task or conversation the user started', () => {
    expect(defaultAgent(TEST_HOST, { a: task('a', 'claude', 1) }, { [id(1)]: chat(1, 'codex', 2) })).toBe('codex')
    expect(defaultAgent(TEST_HOST, { a: task('a', 'claude', 3), b: task('b', null, 4) }, { [id(1)]: chat(1, 'codex', 2) })).toBe('claude')
  })

  it('leaves out conversations that are part of other work or a routine\'s run', () => {
    const conversations = {
      [id(1)]: chat(1, 'cursor', 2, { helperOf: id(9) }), [id(2)]: chat(2, 'cursor', 3, { taskId: 'a' }),
      [id(3)]: chat(3, 'cursor', 4, { discussionId: id(8) }), [id(4)]: chat(4, 'cursor', 5, { squadRunId: id(7) }),
      [id(5)]: chat(5, 'cursor', 6, { routineId: id(6) })
    }
    expect(defaultAgent(TEST_HOST, { a: task('a', 'claude', 1) }, conversations)).toBe('claude')
  })

  it('never picks an agent turned off here, and leaves the choice open when more than one is on', () => {
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: ['codex'] })
    expect(defaultAgent(TEST_HOST, {}, { [id(1)]: chat(1, 'codex', 1) })).toBeNull()
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: AGENT_KINDS.filter((kind) => kind !== 'claude') })
    expect(defaultAgent(TEST_HOST, {}, { [id(1)]: chat(1, 'codex', 1) })).toBe('claude')
  })
})

describe('defaultConversationAgent', () => {
  const own = (n: number, patch: Partial<AcpAgent> = {}): AcpAgent => ({ id: id(n), name: 'Mine', icon: null, modes: ['ask'], messageOnly: false, status: 'ready', createdAt: 1, updatedAt: 1, removedAt: null, ...patch })
  const conversations = {
    [id(1)]: chat(1, 'claude', 1),
    [id(2)]: { ...chat(2, 'claude', 5), agent: 'acp' as const, acpAgent: { id: id(20), name: 'Mine' } }
  }

  it('takes the very agent of the user’s the latest conversation ran, which a task never does', () => {
    testCore.setState({ acpAgents: [own(19), own(20)] })
    expect(defaultConversationAgent(TEST_HOST, {}, conversations)).toEqual({ agent: 'acp', acpAgentId: id(20) })
    expect(defaultAgent(TEST_HOST, {}, conversations)).toBe('claude')
  })

  it('never takes one that was removed or whose command is missing', () => {
    for (const patch of [{ removedAt: 9 }, { status: 'missing' as const }]) {
      testCore.setState({ acpAgents: [own(20, patch)] })
      expect(defaultConversationAgent(TEST_HOST, {}, conversations)).toEqual({ agent: 'claude', acpAgentId: null })
    }
  })
})
