import { agentDescriptor, AgentKind, ChatPermissionMode, type AcpAgent, type Conversation } from '@antumi/protocol'

// The agents the user added on the computer (acpAgents.*): instances of the userDefined kind, each
// named, drawn and limited by what core sends, so one added later needs no new app.

// What a new conversation or a handoff can go to: a built-in agent by its kind, or one instance.
export type AgentChoice = { key: string; agent: AgentKind; instance: AcpAgent | null }

export function isUserDefined(agent: AgentKind): boolean {
  return agentDescriptor(agent).userDefined === true
}

// Tells instances apart wherever a pick is kept.
export function choiceKey(agent: AgentKind, instance?: string | null): string {
  return instance ? `${agent}:${instance}` : agent
}

export function acpAgentOf(instances: readonly AcpAgent[] | null, id: string | null | undefined): AcpAgent | null {
  return instances?.find((each) => each.id === id) ?? null
}

// The built-in agents the computer has ready, then the instances that can start. One removed, or
// whose command the computer cannot find, is left out as an agent that is not ready is.
export function agentChoices(builtIn: readonly AgentKind[], instances: readonly AcpAgent[] | null, disabled: readonly AgentKind[] = []): AgentChoice[] {
  const kind = AgentKind.options.find(isUserDefined)
  const added = kind === undefined || disabled.includes(kind) ? [] : (instances ?? []).filter((each) => each.removedAt === null && each.status === 'ready')
  return [
    ...builtIn.map((agent) => ({ key: choiceKey(agent), agent, instance: null })),
    ...added.flatMap((instance) => kind === undefined ? [] : [{ key: choiceKey(kind, instance.id), agent: kind, instance }])
  ]
}

// The icon is the user's own content: drawn only as a PNG bitmap, never read as SVG or markup.
export function acpAgentIcon(instances: readonly AcpAgent[] | null, id: string | null | undefined): string | null {
  const icon = acpAgentOf(instances, id)?.icon
  return icon?.startsWith('data:image/png;base64,') ? icon : null
}

// The modes it may start in that this app knows.
export function acpStartModes(instance: AcpAgent): ChatPermissionMode[] {
  return instance.modes.flatMap((mode) => {
    const known = ChatPermissionMode.safeParse(mode)
    return known.success ? [known.data] : []
  })
}

// Removed on the computer: its conversation is read, and goes on only with another agent.
export function acpRemoved(conversation: Pick<Conversation, 'acpAgent'>, instances: readonly AcpAgent[] | null): boolean {
  const instance = acpAgentOf(instances, conversation.acpAgent?.id)
  return instance !== null && instance.removedAt !== null
}

// Its messages carry only what the user wrote. Until the instance is known, taken to be so: adding
// nothing is right either way.
export function acpMessageOnly(conversation: Pick<Conversation, 'acpAgent'>, instances: readonly AcpAgent[] | null): boolean {
  return Boolean(conversation.acpAgent) && (acpAgentOf(instances, conversation.acpAgent?.id)?.messageOnly ?? true)
}

export function upsertAcpAgent(instances: readonly AcpAgent[], agent: AcpAgent): AcpAgent[] {
  return instances.some((each) => each.id === agent.id) ? instances.map((each) => (each.id === agent.id ? agent : each)) : [...instances, agent]
}
