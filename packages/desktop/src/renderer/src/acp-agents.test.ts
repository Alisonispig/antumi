import { createElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AcpAgent, Conversation } from '@antumi/protocol'
import { acpAgentStanding, conversationAgentLabel, currentAcpAgents, mergeAcpAgents, oneOfEachAgent, stageRunBy, withAcpAgent } from './acp-agents'
import { AcpAgentIcon, ConversationAgentIcon } from './components/ConversationAgentIcon'
import { agentLabel } from './labels'
import { renderToStaticMarkup, seedConversation, testCore } from './test-host'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const agent = (n: number, patch: Partial<AcpAgent> = {}): AcpAgent => ({
  id: id(n), name: `Agent ${n}`, icon: null, modes: ['ask'], messageOnly: false, status: 'ready', createdAt: n, updatedAt: n, removedAt: null, ...patch
})
const chat = (n: number, patch: Partial<Conversation> = {}): Conversation => {
  const conversation: Conversation = { ...seedConversation(id(n)), agent: 'acp', acpAgent: { id: id(1), name: 'Old name' }, ...patch }
  testCore.setState((state) => ({ conversations: { ...state.conversations, [conversation.id]: conversation } }))
  return conversation
}

beforeEach(() => testCore.setState(testCore.getInitialState(), true))

describe('what a conversation’s agent is called', () => {
  it('goes by the list now, then what the conversation kept, then the kind', () => {
    const conversation = chat(50)
    expect(conversationAgentLabel(conversation)).toBe('Old name')
    testCore.setState({ acpAgents: [agent(1, { name: 'New name' })] })
    expect(conversationAgentLabel(conversation)).toBe('New name')
    expect(conversationAgentLabel({ id: conversation.id, agent: 'acp' })).toBe('New name')
    expect(conversationAgentLabel(chat(51, { acpAgent: null }))).toBe(agentLabel('acp'))
    expect(conversationAgentLabel(chat(52, { agent: 'claude', acpAgent: null }))).toBe(agentLabel('claude'))
  })

  it('names a stretch run by another agent than the one there now', () => {
    testCore.setState({ acpAgents: [agent(1), agent(2)] })
    const conversation = chat(50)
    expect(conversationAgentLabel(stageRunBy(conversation, { agent: 'acp', acpAgentId: id(2) }))).toBe('Agent 2')
    expect(conversationAgentLabel(stageRunBy(conversation, { agent: 'codex' }))).toBe(agentLabel('codex'))
  })

  it('draws its own icon, and the kind’s where it has none', () => {
    const icon = 'data:image/png;base64,AAAA'
    expect(renderToStaticMarkup(createElement(AcpAgentIcon, { agent: agent(1, { icon }) }))).toContain(icon)
    expect(renderToStaticMarkup(createElement(ConversationAgentIcon, { conversation: chat(50) }))).toContain('<svg')
    expect(renderToStaticMarkup(createElement(AcpAgentIcon, { agent: agent(2) }))).not.toContain('<img')
    expect(renderToStaticMarkup(createElement(AcpAgentIcon, { agent: undefined }))).toContain('<svg')
  })

  it('draws its icon as an svg like the built-in marks, which the places showing one size by', () => {
    const icon = 'data:image/png;base64,AAAA'
    expect(renderToStaticMarkup(createElement(AcpAgentIcon, { agent: agent(1, { icon }) }))).toMatch(/^<svg class="agent-mark [^>]*viewBox="0 0 24 24"[^>]*><image [^>]*width="24" height="24"/)
  })

  it('tells two of the user’s agents apart', () => {
    const marks = oneOfEachAgent([chat(50), chat(51), chat(52, { acpAgent: { id: id(2), name: 'B' } })])
    expect(marks).toHaveLength(2)
  })
})

describe('the list', () => {
  it('leaves out the removed, in the order they were added', () => {
    expect(currentAcpAgents([agent(3), agent(1), agent(2, { removedAt: 9 })]).map((each) => each.id)).toEqual([id(1), id(3)])
    expect(currentAcpAgents(null)).toEqual([])
  })

  it('takes a change, and keeps one announced while the list was on its way', () => {
    expect(withAcpAgent([agent(1)], agent(1, { name: 'B' }))).toEqual([agent(1, { name: 'B' })])
    const newer = agent(1, { name: 'Newer', updatedAt: 9 })
    expect(mergeAcpAgents([agent(1)], [newer, agent(2)])).toEqual([newer, agent(2)])
    expect(mergeAcpAgents([newer], [agent(1)])).toEqual([newer])
  })
})

it('says an agent is gone only once the list is in', () => {
  const by = { agent: 'acp', acpAgent: { id: id(1), name: 'A' } } as const
  expect(acpAgentStanding(null, by)).toBe('unknown')
  expect(acpAgentStanding([], by)).toBe('removed')
  expect(acpAgentStanding([agent(1, { removedAt: 5 })], by)).toBe('removed')
  expect(acpAgentStanding([agent(1)], by)).toBe('ready')
  expect(acpAgentStanding([], { agent: 'claude' })).toBe('ready')
})
