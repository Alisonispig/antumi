import type { AcpAgent, AgentKind, ChatPermissionMode } from '@antumi/protocol'
import { choiceKey } from './acp-agents'

// key: what picks are kept under. catalogKey: what the model list is read again for.
export function startKeys({ agent, instance, providerId, providerRevision, account }: {
  agent: AgentKind | null
  instance: Pick<AcpAgent, 'id' | 'updatedAt'> | null
  providerId: string | null
  providerRevision?: number
  account?: string | null
}): { key: string; catalogKey: string } {
  const key = `${agent ? choiceKey(agent, instance?.id) : ''}|${providerId ?? ''}|${providerRevision ?? ''}`
  // Accounts differ in the models they list, as an instance may once changed on the computer (its
  // command); a pick stays the user's across both.
  return { key, catalogKey: `${key}|${instance?.updatedAt ?? ''}|${account ?? ''}` }
}

// An instance's modes change only on the computer: a pick it no longer offers is as none, so the
// computer's default applies again. A built-in agent's stays, for the models that take it.
export function keptStartMode(picked: ChatPermissionMode | undefined, offered: readonly ChatPermissionMode[], instance: object | null): ChatPermissionMode | undefined {
  return instance && picked && !offered.includes(picked) ? undefined : picked
}
