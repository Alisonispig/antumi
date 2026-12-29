import { isMessageText, localized, t, useLocale } from './i18n'

const BUILT_IN = [
  'DiscussionRequirements.defaultRequirements', 'DiscussionRequirements.compareRequirements', 'DiscussionRequirements.deepRequirements',
  'DiscussionRequirements.debateRequirements', 'DiscussionRequirements.relayRequirements'
] as const

export const defaultRequirements = (): string => t('DiscussionRequirements.defaultRequirements')

// Built-in requirements, saved or filled in under any language, in the interface's. Told by their
// exact text: one changed character makes them the user's own, which stay as written.
export function useRequirementsInLanguage(text: string): string {
  useLocale((s) => s.language)
  const key = BUILT_IN.find((each) => isMessageText(each, text))
  return key ? t(key) : text
}

// Sent to the agents as they are, so in Chinese whatever the interface.
const PRO = '正方：支持题目中的主张，全程坚持这一立场，回应反方的质疑。'
const CON = '反方：反对题目中的主张，全程坚持这一立场，指出正方的漏洞和风险。'
const JUDGE = '裁判：不站队，指出双方论证的强弱，总结时给出裁决和理由。'

// A debate's stances for `count` members: sides by turns, and with three or more the last judges
// and chairs; with two, each side argues and the first sums up.
export function debateStances(count: number): { roles: string[]; chair: number } {
  const judged = count >= 3
  const sides = Array.from({ length: judged ? count - 1 : count }, (_, index) => (index % 2 === 0 ? PRO : CON))
  return { roles: judged ? [...sides, JUDGE] : sides, chair: judged ? count - 1 : 0 }
}

// The styles a round table can take. Debate and relay are round tables too, with stances or a way
// of answering asked for: they promise nothing the rounds do not do. `stances`: the preset also
// sets the members' stances and the chair.
export const DISCUSSION_REQUIREMENT_PRESETS: readonly { id: string; label: string; description: string; text: string; roundtable?: true; stances?: true }[] = localized(() => ([
  { id: 'concise', label: t('discussionRequirements.conciseDiscussion'), description: t('discussionRequirements.beSpecificExplainReasoningAndAimForUnder'), text: defaultRequirements() },
  { id: 'compare', label: t('discussionRequirements.compareApproaches'), description: t('discussionRequirements.compareBenefitsCostsRisksAndApplicability'), text: t('DiscussionRequirements.compareRequirements') },
  { id: 'deep', label: t('discussionRequirements.inDepthAnalysis'), description: t('discussionRequirements.developArgumentsFullyWithEvidenceCounterexamplesAndUncertainty'), text: t('DiscussionRequirements.deepRequirements') },
  { id: 'debate', label: t('discussionRequirements.debate'), description: t('discussionRequirements.debateDescription'), roundtable: true, stances: true, text: t('DiscussionRequirements.debateRequirements') },
  { id: 'relay', label: t('discussionRequirements.relay'), description: t('discussionRequirements.relayDescription'), roundtable: true, text: t('DiscussionRequirements.relayRequirements') }
]))
