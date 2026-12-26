import { describe, expect, it } from 'vitest'
import { AcpAgent, AcpAgentInput, acpCommandProblem } from './acp-agent'
import { AGENT_KINDS, AgentKind, agentOrder, isAgentKind, isBuiltInAgent } from './agent'
import { AGENT_DESCRIPTORS, AGENT_READS, agentDescriptor } from './agents'
import { Conversation, ConversationStage } from './conversation'
import { ENVIRONMENT_TOOLS } from './environment'
import { MOBILE_METHODS, MOBILE_NOTIFICATIONS, mobileMayCall } from './mobile-access'
import { RoutineAgent } from './routine'
import { rpcSchemas } from './rpc'
import { webMayCall } from './web-access'

const id = '11111111-1111-4111-8111-111111111111'

describe('the kind of the users\' own agents', () => {
  it('is a kind like the others, but in no list of what is installed or assignable', () => {
    expect(isAgentKind('acp')).toBe(true)
    expect(isBuiltInAgent('acp')).toBe(false)
    expect(AGENT_KINDS).not.toContain('acp')
    expect(ENVIRONMENT_TOOLS).not.toContain('acp')
    expect(RoutineAgent.safeParse('acp').success).toBe(false)
    expect(Object.entries(AGENT_DESCRIPTORS).filter(([, descriptor]) => 'userDefined' in descriptor).map(([kind]) => kind)).toEqual(['acp'])
    expect(AGENT_READS).toContain('agent-acp')
    expect(agentDescriptor('acp', 'en').label).toBe('Custom ACP agent')
    expect([...AgentKind.options].sort((a, b) => agentOrder(a) - agentOrder(b))).toEqual([...AGENT_KINDS, 'acp'])
  })
})

describe('acpAgents', () => {
  it('lets a phone see them and change none', () => {
    expect(Object.keys(MOBILE_METHODS).filter((method) => method.startsWith('acpAgents.'))).toEqual(['acpAgents.list'])
    expect(mobileMayCall('acpAgents.list', 'view')).toBe(true)
    expect(MOBILE_NOTIFICATIONS.has('acpAgents.changed')).toBe(true)
    for (const method of ['acpAgents.config', 'acpAgents.save', 'acpAgents.remove', 'acpAgents.test'] as const) {
      expect(mobileMayCall(method, 'operate'), method).toBe(false)
      expect(webMayCall(method), method).toBe(true)
    }
    expect(Object.keys(AcpAgent.shape)).toEqual(['id', 'name', 'icon', 'modes', 'messageOnly', 'status', 'createdAt', 'updatedAt', 'removedAt'])
  })

  it('reads a status a newer core made up as ready', () => {
    expect(AcpAgent.parse({ id, name: 'A', icon: null, modes: ['ask'], messageOnly: false, status: 'later', createdAt: 1, updatedAt: 1, removedAt: null }).status).toBe('ready')
  })

  it('takes a program and its arguments, never a NUL or a variable no shell could name', () => {
    const input = { name: ' Mine ', command: 'mine', args: ['--acp', ''], env: [{ name: 'TOKEN', value: '' }], messageOnly: false }
    expect(AcpAgentInput.parse(input)).toEqual({ ...input, name: 'Mine' })
    for (const bad of [{ name: '  ' }, { name: 'x'.repeat(61) }, { command: ' ' }, { command: 'a\0b' }, { args: ['a\0'] }, { args: Array(101).fill('') }, { env: [{ name: '1A' }] }, { env: [{ name: 'A-B' }] }, { env: [{ name: 'A', value: '\0' }] }]) {
      expect(AcpAgentInput.safeParse({ ...input, ...bad }).success, JSON.stringify(bad).slice(0, 60)).toBe(false)
    }
  })

  it('takes a bare name or an absolute path as the command', () => {
    for (const command of ['gemini', 'my agent', '/usr/local/bin/x', 'x.py']) expect(acpCommandProblem(command, false), command).toBeNull()
    for (const command of ['./x', 'bin/x', '~/x', '..', '.', 'C:\\x.exe']) expect(acpCommandProblem(command, false), command).toBe('relative')
    for (const command of ['gemini', 'x.cmd', 'C:\\a b\\x.exe', 'C:/x.exe', '\\\\host\\share\\x.exe']) expect(acpCommandProblem(command, true), command).toBeNull()
    for (const command of ['.\\x', 'bin/x', 'C:x', '\\x', '/x', '~\\x']) expect(acpCommandProblem(command, true), command).toBe('relative')
  })

  it('names the agent wherever a client picks one, and reads what an older core leaves out', () => {
    const create = { agent: 'acp', acpAgent: id, projectPaths: [] }
    expect(rpcSchemas['conversations.create'].params.parse(create)).toMatchObject({ acpAgent: id })
    expect(rpcSchemas['conversations.chatCatalog'].params.parse(create)).toMatchObject({ acpAgent: id })
    expect(rpcSchemas['conversations.chatCatalogProblem'].params.parse(create)).toMatchObject({ acpAgent: id })
    expect(rpcSchemas['conversations.chatCommands'].params.parse(create)).toMatchObject({ acpAgent: id })
    expect(rpcSchemas['conversations.handoff'].params.parse({ id, agent: 'acp', acpAgent: id, note: '', stopRunning: false })).toMatchObject({ acpAgent: id })
    expect(rpcSchemas['mobile.draftCompletions'].params.parse({ ...create, projectPaths: ['/p'], permissionMode: 'ask', kind: 'mention', query: '' })).toMatchObject({ acpAgent: id })
    const old = { id, title: 'T', titleLocked: false, agent: 'claude', workspacePath: '/p', projectPaths: [], managedWorkspace: true, sessionId: null, createdAt: 1, updatedAt: 1 }
    expect(Conversation.parse(old).acpAgent).toBeUndefined()
    const stage = { id, conversationId: id, agent: 'claude', providerSessionId: null, sessionId: null, receivedSequence: 0, startedAt: 1, endedAt: null, exitCode: null }
    expect(ConversationStage.parse(stage).acpAgentId).toBeUndefined()
  })
})

describe('a message as typed', () => {
  const id = '00000000-0000-4000-8000-000000000001'

  it('keeps the space around it for core to decide on, and is still not blank', () => {
    const text = ' \n x \n'
    expect(rpcSchemas['conversations.send'].params.parse({ id, text }).text).toBe(text)
    expect(rpcSchemas['conversations.rewind'].params.parse({ id, stageId: id, itemId: 'u:1', text }).text).toBe(text)
    expect(rpcSchemas['conversations.respond'].params.parse({ id, requestId: 'r', decision: 'deny', message: text }).message).toBe(text)
    expect(rpcSchemas['conversations.send'].params.safeParse({ id, text: ' \n' }).success).toBe(false)
  })
})
