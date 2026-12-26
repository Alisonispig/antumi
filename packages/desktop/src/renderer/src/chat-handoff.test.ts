import { beforeEach, describe, expect, it } from 'vitest'
import { agentChoiceValue, agentOfChoice, cancelHandoff, chooseHandoffMode, chooseHandoffModel, proposeHandoff, useHandoffs } from './chat-handoff'

describe('pending handoffs', () => {
  beforeEach(() => useHandoffs.setState({}, true))

  it('keeps one per conversation, and picking another agent starts its model over', () => {
    proposeHandoff('a', 'codex')
    chooseHandoffModel('a', { model: 'gpt-5', effort: 'high' })
    proposeHandoff('b', 'claude')
    expect(useHandoffs.getState()).toEqual({ a: { agent: 'codex', model: 'gpt-5', effort: 'high' }, b: { agent: 'claude' } })
    proposeHandoff('a', 'cursor')
    expect(useHandoffs.getState().a).toEqual({ agent: 'cursor' })
  })

  it('keeps the mode picked when the model changes, and starts it over with another agent', () => {
    proposeHandoff('a', 'codex')
    chooseHandoffMode('a', 'readOnly')
    chooseHandoffModel('a', { model: 'gpt-5' })
    expect(useHandoffs.getState().a).toEqual({ agent: 'codex', permissionMode: 'readOnly', model: 'gpt-5' })
    chooseHandoffModel('a', {})
    expect(useHandoffs.getState().a).toEqual({ agent: 'codex', permissionMode: 'readOnly' })
    proposeHandoff('a', 'claude')
    expect(useHandoffs.getState().a).toEqual({ agent: 'claude' })
  })

  it('takes a model or mode only for a handoff being set up, and forgets one called off', () => {
    chooseHandoffModel('a', { model: 'gpt-5' })
    chooseHandoffMode('a', 'plan')
    expect(useHandoffs.getState().a).toBeUndefined()
    proposeHandoff('a', 'codex')
    cancelHandoff('a')
    expect(useHandoffs.getState()).toEqual({})
  })
})

it('keeps which of the user’s own agents was picked through a change of model or mode', () => {
  const own = '00000001-0000-4000-8000-000000000000'
  const { agent, acpAgentId } = agentOfChoice(own)
  proposeHandoff('a', agent, acpAgentId)
  chooseHandoffModel('a', { model: 'm' })
  chooseHandoffMode('a', 'ask')
  expect(useHandoffs.getState().a).toMatchObject({ agent: 'acp', acpAgentId: own })
  expect(agentChoiceValue({ agent, acpAgentId })).toBe(own)
  expect(agentOfChoice('codex')).toEqual({ agent: 'codex' })
})
