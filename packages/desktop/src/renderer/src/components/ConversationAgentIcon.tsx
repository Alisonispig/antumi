import type { AcpAgent, AgentKind } from '@antumi/protocol'
import { useState } from 'react'
import { acpAgentRef, findAcpAgent, isUserDefined, runByName, stageRunBy, USER_AGENT_KIND, type RunBy } from '../acp-agents'
import { coreOf, hostOf } from '../hosts'
import { AgentIcon } from './icons'

// The picture the user gave an agent of theirs; the kind's own mark where there is none, or it cannot
// be drawn.
export function AcpAgentIcon({ agent }: { agent: Pick<AcpAgent, 'icon'> | undefined }) {
  const [broken, setBroken] = useState<string | null>(null)
  const icon = agent?.icon
  if (!icon || icon === broken) return <AgentIcon agent={USER_AGENT_KIND} />
  // Inside an svg, as the built-in marks are: what sizes those, by class or by tag, sizes this too.
  return (
    <svg className="agent-mark acp-agent-icon" viewBox="0 0 24 24" aria-hidden="true">
      <image href={icon} width="24" height="24" onError={() => setBroken(icon)} />
    </svg>
  )
}

// The mark of the agent a conversation runs, on whichever host has the conversation.
export function ConversationAgentIcon({ conversation }: { conversation: RunBy }) {
  const agent = coreOf(hostOf(conversation.id))((s) => findAcpAgent(s.acpAgents, acpAgentRef(s.conversations, conversation)))
  return isUserDefined(conversation.agent) ? <AcpAgentIcon agent={agent} /> : <AgentIcon agent={conversation.agent} />
}

// Who ran one stretch of the conversation, by its name now.
export function useStageAgent(conversationId: string, stage: { agent: AgentKind; acpAgentId?: string | null }): { by: RunBy; name: string } {
  const conversation = coreOf(hostOf(conversationId))((s) => s.conversations[conversationId])
  const by = stageRunBy({ id: conversationId, acpAgent: conversation?.acpAgent }, stage)
  return { by, name: useConversationAgentLabel(by) }
}

// Its name, kept current where the row would not be drawn again for a rename.
export function ConversationAgentName({ conversation }: { conversation: RunBy }) {
  return <>{useConversationAgentLabel(conversation)}</>
}

export function useConversationAgentLabel(conversation: RunBy): string {
  return coreOf(hostOf(conversation.id))((s) => runByName(s, conversation))
}
