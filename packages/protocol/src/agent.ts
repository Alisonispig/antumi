import { z } from 'zod'

// Its own module so chat and task can both use it: a task keeps the chat options it starts in.
// The built-in agents, each found on this machine by its kind. The kind of the agents users add
// (AgentDescriptor.userDefined) is left out: lists of what is installed, tracked or assignable go by these.
export const AGENT_KINDS = ['claude', 'codex', 'cursor', 'opencode', 'pi', 'dsh', 'antigravity', 'zcode', 'kimi', 'gemini', 'codebuddy', 'codearts', 'trae', 'omp', 'hermes', 'workbuddy', 'mcode', 'qoder', 'qodercn', 'kiro', 'doubao', 'raccoon', 'openclaw', 'penguin'] as const
export const AgentKind = z.enum([...AGENT_KINDS, 'acp'])
export type AgentKind = z.infer<typeof AgentKind>

export function isAgentKind(value: string): value is AgentKind {
  return AgentKind.options.some((kind) => kind === value)
}

export function isBuiltInAgent(value: string): value is (typeof AGENT_KINDS)[number] {
  return AGENT_KINDS.some((kind) => kind === value)
}

// A kind's place in a list ordered as AGENT_KINDS, the users' own agents after every built-in one.
export function agentOrder(kind: AgentKind): number {
  return AgentKind.options.indexOf(kind)
}
