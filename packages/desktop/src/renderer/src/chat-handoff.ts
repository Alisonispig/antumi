import { create } from 'zustand'
import { isBuiltInAgent, type AgentKind, type ChatPermissionMode } from '@antumi/protocol'
import { USER_AGENT_KIND } from './acp-agents'

// A conversation's handoff while the user sets it up in its composer: the agent picked to take the
// work over, and the mode, model, effort and speed tier it starts in. Nothing happens until the
// composer sends it. modelProvider: the provider picked for it, null its own account; absent, as the
// conversation's. account: which of its own signed-in accounts, null its active one. serviceTier null:
// its default picked; account and serviceTier absent: as core keeps them for the agent. acpAgentId: which
// of the user's own agents, where `agent` is their kind.
export type PendingHandoff = { agent: AgentKind; acpAgentId?: string; permissionMode?: ChatPermissionMode; model?: string; effort?: string; serviceTier?: string | null; modelProvider?: string | null; account?: string | null }

// What a pick of model, effort or speed leaves of the handoff: who takes over, its mode and where it runs.
function kept(pending: PendingHandoff): PendingHandoff {
  return { agent: pending.agent, ...(pending.acpAgentId ? { acpAgentId: pending.acpAgentId } : {}), ...(pending.permissionMode ? { permissionMode: pending.permissionMode } : {}), ...(pending.modelProvider !== undefined ? { modelProvider: pending.modelProvider } : {}), ...(pending.account !== undefined ? { account: pending.account } : {}) }
}

export const useHandoffs = create<Record<string, PendingHandoff>>()(() => ({}))

export function proposeHandoff(conversationId: string, agent: AgentKind, acpAgentId?: string | null): void {
  useHandoffs.setState({ [conversationId]: { agent, ...(acpAgentId ? { acpAgentId } : {}) } })
}

// One agent as a row of the route menu names it: an agent of the user's by its id, any other by its kind.
export function agentChoiceValue({ agent, acpAgentId }: { agent: AgentKind; acpAgentId?: string | null }): string {
  return acpAgentId ?? agent
}

export function agentOfChoice(value: string): { agent: AgentKind; acpAgentId?: string } {
  return isBuiltInAgent(value) ? { agent: value } : { agent: USER_AGENT_KIND, acpAgentId: value }
}

// The model, effort and speed, as one choice: what it leaves out goes back to the default.
export function chooseHandoffModel(conversationId: string, choice: { model?: string; effort?: string; serviceTier?: string | null }): void {
  useHandoffs.setState((state) => {
    const pending = state[conversationId]
    return pending ? { [conversationId]: { ...kept(pending), ...choice } } : {}
  })
}

// Another provider lists other models: the model, effort and speed go back to its default.
export function chooseHandoffProvider(conversationId: string, modelProvider: string | null): void {
  useHandoffs.setState((state) => {
    const pending = state[conversationId]
    return pending ? { [conversationId]: { ...kept(pending), modelProvider } } : {}
  })
}

// So does another of its own accounts.
export function chooseHandoffAccount(conversationId: string, account: string | null): void {
  useHandoffs.setState((state) => {
    const pending = state[conversationId]
    return pending ? { [conversationId]: { ...kept(pending), account } } : {}
  })
}

export function chooseHandoffMode(conversationId: string, permissionMode: ChatPermissionMode): void {
  useHandoffs.setState((state) => {
    const pending = state[conversationId]
    return pending ? { [conversationId]: { ...pending, permissionMode } } : {}
  })
}

export function cancelHandoff(conversationId: string): void {
  useHandoffs.setState((state) => {
    const { [conversationId]: _cancelled, ...rest } = state
    return rest
  }, true)
}
