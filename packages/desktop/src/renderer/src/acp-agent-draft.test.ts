import { describe, expect, it } from 'vitest'
import { AcpAgentInput, type AcpAgentConfig } from '@antumi/protocol'
import { acpAgentDraftOf, acpAgentInput, acpAgentProblems, acpAgentSavable, acpAgentTestInput, argRow, envRow, moved, newAcpAgentDraft } from './acp-agent-draft'

const config: AcpAgentConfig = {
  id: '00000001-0000-4000-8000-000000000000', name: 'Mine', icon: null, modes: ['ask'], messageOnly: true, status: 'ready', createdAt: 1, updatedAt: 1, removedAt: null,
  command: '/opt/agent', args: ['--acp', '', ' two words '], env: ['TOKEN', 'REGION', 'OLD']
}

describe('what the form sends', () => {
  it('keeps a saved value left alone, replaces one written over and leaves out one cleared', () => {
    const draft = acpAgentDraftOf(config)
    const env = draft.env.filter(({ name }) => name !== 'OLD').map((row) => row.name === 'REGION' ? { ...row, value: 'eu' } : row)
    expect(acpAgentInput({ ...draft, env: [...env, { ...envRow('EMPTY') }, envRow()] }).env).toEqual([{ name: 'TOKEN' }, { name: 'REGION', value: 'eu' }, { name: 'EMPTY', value: '' }])
  })

  it('sends arguments as they are, blanks and spaces too', () => {
    const input = acpAgentInput(acpAgentDraftOf(config))
    expect(input.args).toEqual(['--acp', '', ' two words '])
    expect(AcpAgentInput.parse(input).args).toEqual(input.args)
    expect(input).toMatchObject({ id: config.id, messageOnly: true })
  })

  it('tests a new one without an id or a name', () => {
    expect(acpAgentTestInput({ ...newAcpAgentDraft(), command: ' agent ', args: [argRow('a b')] })).toEqual({ command: 'agent', args: ['a b'], env: [] })
  })
})

describe('what stands in the way', () => {
  const draft = { ...newAcpAgentDraft(), name: 'A', command: '/opt/agent' }
  it('points out a relative path and a whole command line', () => {
    expect(acpAgentProblems({ ...draft, command: './agent' }, false).command).toBe('relative')
    expect(acpAgentProblems({ ...draft, command: 'npx agent --acp' }, false).command).toBe('line')
    expect(acpAgentProblems({ ...draft, command: '/Applications/My Agent' }, false).command).toBeNull()
  })

  it('takes no variable twice, nor one with a bad name', () => {
    expect([...acpAgentProblems({ ...draft, env: [envRow('PATH'), envRow('Path')] }, true).env.values()]).toEqual(['duplicate'])
    expect(acpAgentProblems({ ...draft, env: [envRow('PATH'), envRow('Path')] }, false).env.size).toBe(0)
    expect(acpAgentSavable({ ...draft, env: [envRow('A-B')] }, false)).toBe(false)
  })

  it('saves only with a name and a command', () => {
    expect(acpAgentSavable(draft, false)).toBe(true)
    expect(acpAgentSavable({ ...draft, name: ' ' }, false)).toBe(false)
    expect(acpAgentSavable({ ...draft, command: '' }, false)).toBe(false)
  })
})

it('moves a row one place', () => {
  expect(moved(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b'])
  expect(moved(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
})
