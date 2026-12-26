import { describe, expect, it, vi } from 'vitest'
import { Conversation, type AcpAgent } from '@antumi/protocol'
import { acpAgentIcon, acpMessageOnly, acpRemoved, acpStartModes, agentChoices, choiceKey, isUserDefined, upsertAcpAgent } from './acp-agents'
import { agentName, where } from './labels'
import { requestModelCatalog } from './model-catalog'

const first = '11111111-1111-4111-8111-111111111111'
const second = '22222222-2222-4222-8222-222222222222'
const PNG = 'data:image/png;base64,iVBORw0KGgo='

const instance = (id: string, changes: Partial<AcpAgent> = {}): AcpAgent => ({
  id, name: 'Muse', icon: null, modes: ['ask'], messageOnly: false, status: 'ready', createdAt: 1, updatedAt: 1, removedAt: null, ...changes
})

const chat = (changes: Record<string, unknown> = {}) => Conversation.parse({
  id: crypto.randomUUID(), title: '', titleLocked: false, agent: 'acp', acpAgent: { id: first, name: 'Old name' },
  workspacePath: '/work/app', projectPaths: ['/work/app'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1, ...changes
})

describe('what a new conversation can go to', () => {
  it('lists the instances that can start after the built-in agents', () => {
    const choices = agentChoices(['claude'], [
      instance(first), instance(second, { name: 'Other' }),
      instance(crypto.randomUUID(), { removedAt: 5 }), instance(crypto.randomUUID(), { status: 'missing' })
    ])
    expect(choices.map((each) => [each.key, each.instance?.name ?? null])).toEqual([
      ['claude', null], [choiceKey('acp', first), 'Muse'], [choiceKey('acp', second), 'Other']
    ])
    expect(choices.slice(1).every((each) => isUserDefined(each.agent))).toBe(true)
  })

  it('has none from a computer that keeps none, for a task, or with the kind turned off', () => {
    expect(agentChoices(['claude'], null).map((each) => each.key)).toEqual(['claude'])
    expect(agentChoices(['claude'], [instance(first)], ['acp']).map((each) => each.key)).toEqual(['claude'])
  })

  it('takes the modes from the instance, leaving out one this app does not know', () => {
    expect(acpStartModes(instance(first, { modes: ['ask', 'made-up-later'] }))).toEqual(['ask'])
  })
})

describe('an instance as a conversation shows it', () => {
  it('names it by the list, else by the conversation, else by the kind', () => {
    const conversation = chat()
    expect(agentName(conversation.agent, conversation.acpAgent, [instance(first)])).toBe('Muse')
    expect(where(conversation, [instance(first)])).toBe('Muse · app')
    expect(where(conversation, null)).toBe('Old name · app')
    expect(agentName('acp')).toMatch(/ACP/)
  })

  it('draws only a PNG data URL as its icon', () => {
    expect(acpAgentIcon([instance(first, { icon: PNG })], first)).toBe(PNG)
    for (const icon of [null, 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', '<svg/>']) {
      expect(acpAgentIcon([instance(first, { icon })], first), String(icon)).toBeNull()
    }
    expect(acpAgentIcon(null, first)).toBeNull()
  })

  it('knows a removed one, and takes an unknown one to receive only what is written', () => {
    const conversation = chat()
    expect(acpRemoved(conversation, [instance(first, { removedAt: 5 })])).toBe(true)
    expect(acpRemoved(conversation, null)).toBe(false)
    expect(acpMessageOnly(conversation, null)).toBe(true)
    expect(acpMessageOnly(conversation, [instance(first)])).toBe(false)
    expect(acpMessageOnly(conversation, [instance(first, { messageOnly: true })])).toBe(true)
    expect(acpMessageOnly(chat({ agent: 'claude', acpAgent: undefined }), null)).toBe(false)
  })

  it('keeps the list in order as one changes or is added', () => {
    const list = [instance(first), instance(second)]
    expect(upsertAcpAgent(list, instance(first, { name: 'New' })).map((each) => each.name)).toEqual(['New', 'Muse'])
    expect(upsertAcpAgent([], instance(first))).toHaveLength(1)
  })

  it('asks for its models by instance', async () => {
    const read = vi.fn(async () => null)
    await requestModelCatalog(read, 'acp', null, null, first)
    expect(read).toHaveBeenCalledWith({ agent: 'acp', acpAgent: first })
  })
})
