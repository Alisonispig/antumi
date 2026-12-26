import { beforeAll, describe, expect, it } from 'vitest'
import { AGENT_DESCRIPTORS, AgentKind, agentDescriptor, type AcpAgent as ProtocolAcpAgent } from '@antumi/protocol'
import { acpIcon, acpMessageOnly, acpRemoved, acpStamp, isUserDefined, parseAcpAgent, parseAcpAgents, upsertAcpAgent } from '../entry/src/main/ets/model/acp-agents'
import { agentName, parseCachedConversation, parseConversation, where } from '../entry/src/main/ets/model/conversation'
import { waitingContext } from '../entry/src/main/ets/model/conversation-rows'
import { AGENT_ORDER, agentChoices, keptMode, modeNote, resolveStartMode, startModes } from '../entry/src/main/ets/model/start'
import { modeDescription, modeName } from '../entry/src/main/ets/model/chat-text'
import { helloJson } from '../entry/src/main/ets/link/pairing'
import { useResourceWords } from './words'

// The agents the user added on the computer, as the HarmonyOS app reads and offers them: names,
// icons and modes all come from core, so one added later needs no new app.

const MUSE = '2b0f3c1e-7a9d-4c58-9d1e-0c6a5b4f3e21'
const GONE = '3c1f4d2f-8b0e-4d69-8e2f-1d7b6c5a4f32'
const LOST = '4d2a5e30-9c1f-4e7a-9f30-2e8c7d6b5a43'
const PNG = 'data:image/png;base64,iVBORw0KGgo='

function added(change: Partial<ProtocolAcpAgent> = {}): ProtocolAcpAgent {
  return { id: MUSE, name: 'Muse', icon: PNG, modes: ['ask'], messageOnly: false, status: 'ready', createdAt: 1, updatedAt: 2, removedAt: null, ...change }
}

const instances = parseAcpAgents(JSON.parse(JSON.stringify([
  added(), added({ id: GONE, name: 'Old', removedAt: 5, messageOnly: true }), added({ id: LOST, name: 'Lost', status: 'missing' })
])))

const ref = { id: MUSE, name: 'Muse as it was' }

beforeAll(() => useResourceWords())

describe('the kind whose agents the user adds', () => {
  it('is the one protocol marks as the user\'s, under its descriptor\'s name and modes', () => {
    for (const kind of AgentKind.options) expect(isUserDefined(kind), kind).toBe(agentDescriptor(kind).userDefined === true)
    expect(AGENT_ORDER.some(isUserDefined)).toBe(false)
    expect(agentName('acp')).toBe(AGENT_DESCRIPTORS.acp.label)
    for (const [mode, { label, description }] of Object.entries(AGENT_DESCRIPTORS.acp.modes)) {
      expect(modeName('acp', mode)).toBe(label)
      expect(modeDescription('acp', mode)).toBe(description)
    }
  })

  it('is named in the hello, or the computer would keep its conversations from the phone', () => {
    const hello = JSON.parse(helloJson({ name: 'n', platform: 'other', app: 'a' }))
    expect(hello.reads).toContain(AGENT_DESCRIPTORS.acp.clientRead)
  })
})

describe('what can be started with', () => {
  it('lists the built-ins, then those added that can start, each with its own name and icon', () => {
    const choices = agentChoices(['claude', 'codex'], instances)
    expect(choices.map((each) => each.key)).toEqual(['claude', 'codex', `acp:${MUSE}`])
    expect(choices[2]).toMatchObject({ agent: 'acp', acpAgent: MUSE, name: 'Muse', icon: PNG, modes: ['ask'] })
  })

  it('offers none for a task or on a computer without them, and none while the kind is turned off', () => {
    expect(agentChoices(['claude'], null).map((each) => each.key)).toEqual(['claude'])
    expect(agentChoices(['claude'], instances, ['acp']).map((each) => each.key)).toEqual(['claude'])
    // Never the bare kind, whatever the computer's environment check says of it.
    expect(agentChoices(['acp'], null)).toEqual([])
  })

  it('keeps a mode picked while the changed one still starts in it', () => {
    expect(keptMode('ask', ['ask'])).toBe('ask')
    expect(keptMode('ask', ['plan'])).toBeNull()
    expect(keptMode(null, ['ask'])).toBeNull()
  })

  it('starts in the modes core gives, and names the instance where the default is not among them', () => {
    expect(startModes('acp', null)).toEqual(['ask'])
    const choice = resolveStartMode('acp', ['ask'], null, null, 'plan', false)
    expect(choice).toEqual({ mode: 'ask', fallbackFrom: 'plan' })
    expect(modeNote('acp', choice, 'Muse').text).toContain('Muse')
    expect(resolveStartMode('acp', ['plan'], null, null, null, false).mode).toBe('plan')
  })
})

describe('how a conversation of one shows', () => {
  const conversation = parseConversation({ id: 'c', agent: 'acp', acpAgent: ref, projectPaths: ['/repo/web'] })!

  it('goes by the name it has now, else the one it was told, else the kind\'s', () => {
    expect(where(conversation, instances)).toBe('Muse · web')
    expect(where(conversation)).toBe('Muse as it was · web')
    expect(waitingContext(conversation, undefined, instances)).toBe('Muse · web')
    expect(agentName('acp', null, instances)).toBe(AGENT_DESCRIPTORS.acp.label)
    expect(parseCachedConversation(JSON.parse(JSON.stringify(conversation)))?.acpAgent).toEqual(ref)
  })

  it('draws only a PNG bitmap as its icon, else the kind\'s mark', () => {
    expect(acpIcon(ref, instances)).toBe(PNG)
    expect(acpIcon(ref, null)).toBe('')
    for (const icon of [null, 'data:image/svg+xml;base64,PHN2Zz4=', 'https://example.com/a.png', '<svg/>']) {
      expect(acpIcon(ref, parseAcpAgents(JSON.parse(JSON.stringify([added({ icon })])))), String(icon)).toBe('')
      expect(agentChoices([], parseAcpAgents(JSON.parse(JSON.stringify([added({ icon })]))))[0]!.icon).toBe('')
    }
  })

  it('knows one removed, and one that takes only what the user writes', () => {
    expect(acpRemoved(ref, instances)).toBe(false)
    expect(acpRemoved({ id: GONE, name: 'Old' }, instances)).toBe(true)
    expect(acpRemoved({ id: GONE, name: 'Old' }, null)).toBe(false)
    expect(acpMessageOnly(ref, instances)).toBe(false)
    expect(acpMessageOnly({ id: GONE, name: 'Old' }, instances)).toBe(true)
    // Not known yet: nothing is added, which is right either way.
    expect(acpMessageOnly(ref, null)).toBe(true)
    expect(acpMessageOnly(null, instances)).toBe(false)
  })

  it('takes a change in place, or a new one at the end, and tells a list to draw it again', () => {
    const renamed = parseAcpAgent(JSON.parse(JSON.stringify(added({ name: 'Muse 2', updatedAt: 9 }))))!
    const next = upsertAcpAgent(instances, renamed)
    expect(next.map((each) => each.name)).toEqual(['Muse 2', 'Old', 'Lost'])
    expect([acpStamp(ref, instances), acpStamp(ref, next), acpStamp(null, next)]).toEqual([2, 9, 0])
    expect(upsertAcpAgent([], renamed)).toEqual([renamed])
  })
})
