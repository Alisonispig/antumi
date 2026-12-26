import { currentAcpAgents, findAcpAgent, isUserDefined } from './acp-agents'
import { latestStartedAgent, type AgentKind, type Conversation, type Task } from '@antumi/protocol'
import { currentInstalledAgents } from './installed-agents'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// `acpAgentId`: which of the user's own, for one of those.
export type AgentChoice = { agent: AgentKind | null; acpAgentId: string | null }

// New work, a task or a conversation, takes the agent picked for the latest one the user started
// (latestStartedAgent), which is usually right. An agent that is not installed here is never the
// default: the only one that is stands in, when there is exactly one, and otherwise the choice is left open.
export function defaultAgent(host: HostKey, tasks: Readonly<Record<string, Task>>, conversations: Readonly<Record<string, Conversation>>): AgentKind | null {
  const wanted = latestStartedAgent(Object.values(tasks), Object.values(conversations).filter(({ agent }) => !isUserDefined(agent)))
  const installed = currentInstalledAgents(host)
  if (wanted && installed.includes(wanted)) return wanted
  return installed.length === 1 ? installed[0]! : null
}

// The same for a conversation, which the user's own agents can hold too: a task or a team cannot, so
// theirs leaves those out.
export function defaultConversationAgent(host: HostKey, tasks: Readonly<Record<string, Task>>, conversations: Readonly<Record<string, Conversation>>): AgentChoice {
  const all = Object.values(conversations)
  if (isUserDefined(latestStartedAgent(Object.values(tasks), all))) {
    const latest = all.filter((each) => isUserDefined(each.agent) && latestStartedAgent([], [each]) !== null).sort((a, b) => b.createdAt - a.createdAt)[0]
    const agent = findAcpAgent(currentAcpAgents(coreOf(host).getState().acpAgents), latest?.acpAgent)
    if (latest && agent?.status === 'ready') return { agent: latest.agent, acpAgentId: agent.id }
  }
  return { agent: defaultAgent(host, tasks, conversations), acpAgentId: null }
}
