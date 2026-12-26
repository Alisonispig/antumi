import { AgentKind, agentDescriptor, latestStartedAgent, type Conversation, type Task } from '@antumi/protocol'
import { Rejection } from './rejection'

// The kinds that stand for whatever the user added: they work in the user's own conversations alone,
// so everything else that takes an agent refuses them.
const USER_DEFINED: ReadonlySet<unknown> = new Set(AgentKind.options.filter((kind) => agentDescriptor(kind).userDefined))

export function userDefinedRefusal(): Rejection {
  return new Rejection('agent-user-defined', '自定义 ACP 智能体只能用于你自己的会话')
}

// For an agent set to get the user's words alone. Its own reason, which clients show the text of:
// theirs for a handoff refused says nothing of a message.
export function unsureWordsRefusal(): Rejection {
  return new Rejection('acp-agent-words-unsure', '它只接收你写的内容，这条消息里可能有 Antumi 加的内容，没有发送。请重新写一条发送')
}

// Whether a request's params name such a kind where an agent goes, on its own or in a list.
export function namesUserDefined(params: unknown): boolean {
  if (Array.isArray(params)) return params.some(namesUserDefined)
  if (typeof params !== 'object' || params === null) return false
  return Object.entries(params).some(([key, value]) => (key === 'agent' && USER_DEFINED.has(value))
    || (key === 'agents' && Array.isArray(value) && value.some((each) => USER_DEFINED.has(each)))
    || namesUserDefined(value))
}

// The agent of the latest work the user started that a task can take: never one of their own.
export function latestTaskAgent(tasks: Iterable<Pick<Task, 'agent' | 'createdAt'>>, conversations: Iterable<Conversation>): AgentKind | null {
  return latestStartedAgent(tasks, [...conversations].filter(({ agent }) => !USER_DEFINED.has(agent)))
}

export function refuseUserDefined(agent: AgentKind | null | undefined): void {
  if (agent && USER_DEFINED.has(agent)) throw userDefinedRefusal()
}
