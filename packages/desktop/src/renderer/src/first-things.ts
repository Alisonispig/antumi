import { AGENT_KINDS, agentDescriptor, agentReadiness, conversationProject, isHelper, type AgentKind, type Conversation, type Environment, type ModelProvider, type ProviderReadiness } from '@antumi/protocol'
import { appendComposerInsertion } from './composer-insertions'
import { t } from './i18n'
import { agentLabel } from './labels'
import type { MentionedText } from './chat-mentions'

// The four ways to hand work over, each as one thing to do right now: a new user learns when to use
// which by using it. One goes once its way has been used.
export const FIRST_THINGS = ['understand', 'change', 'review', 'discuss'] as const
export type FirstThing = (typeof FIRST_THINGS)[number]

type Work = {
  tasks: Readonly<Record<string, unknown>>
  conversations: Readonly<Record<string, Conversation>>
  discussions: Readonly<Record<string, unknown>>
}

// A session brought over from a terminal and not gone on with yet is not one the user had here.
const untouchedImport = (each: Conversation) => each.projectGroupPath !== undefined && !each.lastTurn && !each.chat
const ownConversation = (each: Conversation) => !isHelper(each) && !each.taskId && !each.discussionId && !each.squadRunId
  && !each.parentConversationId && !each.routineId && !each.channel && !untouchedImport(each)

export function thingsLeft({ tasks, conversations, discussions }: Work): FirstThing[] {
  const all = Object.values(conversations)
  const used: Record<FirstThing, boolean> = {
    understand: all.some(ownConversation),
    change: Object.keys(tasks).length > 0,
    review: all.some((each) => Boolean(each.parentConversationId)),
    discuss: Object.keys(discussions).length > 0
  }
  return FIRST_THINGS.filter((thing) => !used[thing])
}

// The project of the latest conversation here: one just brought over is in no list of recent projects.
export function latestProject(conversations: Work['conversations']): string | null {
  const latest = Object.values(conversations).filter((each) => each.projectPaths.length > 0).sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return (latest && conversationProject(latest)) ?? null
}

export type ReviewPair = { caller: AgentKind; reviewer: AgentKind }

// Who asks and who reviews: two agents that can work now, of which the first can delegate. The one
// the user usually starts asks, where it can. Null with fewer than two.
export function reviewPair(installed: readonly AgentKind[], usual: AgentKind | null, situation: {
  environment: Environment | null; disabled: readonly AgentKind[]; providers: readonly ModelProvider[]; probes?: ProviderReadiness
}): ReviewPair | null {
  const ready = installed.filter((kind) => agentReadiness(kind, situation.environment, situation.disabled, situation.providers, situation.probes).state === 'ready')
  const callers = ready.filter((kind) => agentDescriptor(kind).capabilities.antumiMcp !== false)
  const caller = usual && callers.includes(usual) ? usual : callers[0]
  const reviewer = ready.find((kind) => kind !== caller)
  return caller && reviewer ? { caller, reviewer } : null
}

const starterTexts = () => [t('FirstThings.understandText'), t('FirstThings.discussText'), ...AGENT_KINDS.map((kind) => t('FirstThings.reviewText', { reviewer: agentLabel(kind) }))]

// The input with a card's words in it. Another card's words left as they were give way; anything
// the user wrote stays, with these after it.
export function withFirstThing(current: MentionedText, text: string): MentionedText {
  const own = current.text.trim() !== '' && !starterTexts().includes(current.text)
  return own ? appendComposerInsertion(current, { text, images: [] }) : { text, mentions: [] }
}
