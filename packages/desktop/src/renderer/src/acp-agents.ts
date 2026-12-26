import { agentDescriptor, type AcpAgent, type AcpAgentRef, type AgentKind, type Conversation } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { perform } from './core-store'
import type { CoreState } from './host-store'
import { coreOf, hostOf } from './hosts'
import { agentLabel } from './labels'

// The agents the user adds by a command (Settings → 外部智能体): each host keeps its own. Every one of
// them is of this one kind, so what tells two apart is the id beside it.

export const ACP_AGENTS_FEATURE = 'acp-agents'
export const USER_AGENT_KIND: AgentKind = 'acp'

export const isUserDefined = (agent: AgentKind | null | undefined): boolean => Boolean(agent && agentDescriptor(agent).userDefined)

// What names the agent of a conversation, or of one stretch of it. By its id alone, for a row made of a
// conversation: the conversation says which.
export type RunBy = { id?: string | null; agent: AgentKind; acpAgent?: AcpAgentRef | null }

export function acpAgentRef(conversations: Readonly<Record<string, Conversation>>, by: RunBy): AcpAgentRef | null {
  return by.acpAgent ?? (by.id && isUserDefined(by.agent) ? conversations[by.id]?.acpAgent : null) ?? null
}

// Asks the host for its list; what it announces from then on keeps it current. Also asked again when the
// user looks for agents anew: whether a command is there is only looked at then.
export async function loadAcpAgents(host: HostKey): Promise<void> {
  const before = coreOf(host).getState()
  const { rpc } = before
  if (!rpc?.features.includes(ACP_AGENTS_FEATURE)) return
  try {
    const agents = await rpc.call('acpAgents.list', {})
    coreOf(host).setState((s) => s.rpc !== rpc ? s : { acpAgents: s.acpAgents === before.acpAgents ? agents : mergeAcpAgents(agents, s.acpAgents ?? []), acpAgentsError: null })
  } catch (error) {
    coreOf(host).setState((s) => s.rpc !== rpc ? s : { acpAgentsError: error instanceof Error ? error.message : String(error) })
  }
}

// One announced while the list was on its way is the newer of the two.
export function mergeAcpAgents(list: readonly AcpAgent[], announced: readonly AcpAgent[]): AcpAgent[] {
  return announced.reduce((merged: AcpAgent[], agent) => {
    const known = merged.find(({ id }) => id === agent.id)
    return known && known.updatedAt >= agent.updatedAt && known.removedAt === agent.removedAt ? merged : withAcpAgent(merged, agent)
  }, [...list])
}

export function withAcpAgent(list: readonly AcpAgent[], agent: AcpAgent): AcpAgent[] {
  return list.some(({ id }) => id === agent.id) ? list.map((each) => each.id === agent.id ? agent : each) : [...list, agent]
}

// Those the user has now, in the order they were added.
export function currentAcpAgents(agents: readonly AcpAgent[] | null): AcpAgent[] {
  return (agents ?? []).filter(({ removedAt }) => removedAt === null).sort((a, b) => a.createdAt - b.createdAt)
}

export function findAcpAgent(agents: readonly AcpAgent[] | null, ref: Pick<AcpAgentRef, 'id'> | null | undefined): AcpAgent | undefined {
  return ref ? agents?.find(({ id }) => id === ref.id) : undefined
}

// Its name now; the one its conversation kept where the list has it no longer.
export function runByName({ acpAgents, conversations }: Pick<CoreState, 'acpAgents' | 'conversations'>, by: RunBy): string {
  if (!isUserDefined(by.agent)) return agentLabel(by.agent)
  const ref = acpAgentRef(conversations, by)
  return findAcpAgent(acpAgents, ref)?.name || ref?.name || agentLabel(by.agent)
}

export function conversationAgentLabel(by: RunBy): string {
  return isUserDefined(by.agent) ? runByName(coreOf(hostOf(by.id)).getState(), by) : agentLabel(by.agent)
}

// Marks for the same agent once: an agent of the user's by its id, any other by its kind.
export function agentMarkKey(by: RunBy): string {
  return acpAgentRef(coreOf(hostOf(by.id)).getState().conversations, by)?.id ?? by.agent
}

export function oneOfEachAgent(all: readonly RunBy[]): RunBy[] {
  return [...new Map([...all].reverse().map((by) => [agentMarkKey(by), by])).values()].reverse()
}

// The agent one stretch of a conversation ran, which a handoff may have changed since.
export function stageRunBy(conversation: Pick<Conversation, 'id' | 'acpAgent'>, stage: { agent: AgentKind; acpAgentId?: string | null }): RunBy {
  const { acpAgentId } = stage
  if (!acpAgentId) return { id: conversation.id, agent: stage.agent }
  return { id: conversation.id, agent: stage.agent, acpAgent: conversation.acpAgent?.id === acpAgentId ? conversation.acpAgent : { id: acpAgentId, name: '' } }
}

export type AcpAgentStanding = 'ready' | 'removed' | 'unknown'

// Whether the conversation's agent is still the user's. Unknown until the list is in: nothing is said
// to be gone on a guess.
export function acpAgentStanding(agents: readonly AcpAgent[] | null, by: RunBy): AcpAgentStanding {
  if (!isUserDefined(by.agent) || !by.acpAgent) return 'ready'
  if (agents === null) return 'unknown'
  const found = findAcpAgent(agents, by.acpAgent)
  return found && found.removedAt === null ? 'ready' : 'removed'
}

// What the composer and the menus ask of the conversation's agent, as the list has it now.
export function useConversationAcpAgent(conversation: Conversation | undefined): { removed: boolean; messageOnly: boolean } {
  const agent = coreOf(hostOf(conversation?.id))((s) => conversation ? findAcpAgent(s.acpAgents, conversation.acpAgent) : undefined)
  const removed = coreOf(hostOf(conversation?.id))((s) => conversation !== undefined && acpAgentStanding(s.acpAgents, conversation) === 'removed')
  return { removed, messageOnly: !removed && agent?.messageOnly === true }
}

export async function removeAcpAgent(host: HostKey, id: string): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('acpAgents.remove', { id })) !== null
}
