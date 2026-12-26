import { agentDescriptor, agentModeText, type AcpAgent, type AgentKind, type ChatPermissionMode, type Conversation } from '@antumi/protocol'
import { acpAgentOf } from './acp-agents'
import { locale, strings, t } from './i18n'

// ref: which of the user's own agents it is. Its name as the list has it now, else as the
// conversation carried it, else the kind's.
export function agentName(agent: AgentKind, ref?: Conversation['acpAgent'], instances: readonly AcpAgent[] | null = null): string {
  return acpAgentOf(instances, ref?.id)?.name ?? ref?.name ?? agentDescriptor(agent, locale === 'zh' ? 'zh-CN' : 'en').label
}

export function modeName(agent: AgentKind, mode: string): string {
  return agentModeText(agent, mode, locale === 'zh' ? 'zh-CN' : 'en')?.label ?? mode
}

export function modeDescription(agent: AgentKind, mode: string): string | null {
  return agentModeText(agent, mode, locale === 'zh' ? 'zh-CN' : 'en')?.description ?? null
}

export function globalPermissionModeName(mode: ChatPermissionMode): string {
  return Object.entries(strings.permissionModeNames).find(([id]) => id === mode)?.[1] ?? mode
}

// A path the agent named, shown from the conversation's project rather than from the root;
// macOS reports /tmp and /var under /private.
export function relativePath(text: string, roots: readonly string[]): string {
  let out = text
  for (const root of roots) {
    const trimmed = root.replace(/\/+$/, '')
    for (const prefix of [`/private${trimmed}/`, `${trimmed}/`]) out = out.split(prefix).join('')
  }
  return out
}

// Whether an approval is for running a command, whose title is then the command itself.
// A reasoning effort as the desktop names it; one it has no name for shows as the agent says it.
export function effortName(effort: string): string {
  const names: Record<string, string> = strings.efforts
  return names[effort] ?? effort
}

// What a level that works differently from a deeper think says under its name; the rest say nothing.
export function effortDetail(effort: string): string | undefined {
  return effort === 'persistent' ? t('persistentHint') : undefined
}

export function isCommandRequest(tool: string | null | undefined): boolean {
  return /bash|command|shell|terminal|exec/i.test(tool ?? '')
}

export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

export function where(conversation: Conversation, instances: readonly AcpAgent[] | null = null): string {
  const project = conversation.projectPaths[0]
  return [agentName(conversation.agent, conversation.acpAgent, instances), project ? folderName(project) : null].filter(Boolean).join(' · ')
}
