import { useEffect, useState } from 'react'
import type { Milestones } from '@antumi/protocol'
import { dayKey } from './day-key'
import { useHosts } from './host-scope'
import type { CoreState } from './host-store'
import { letterYear, planLetter, yearLetterDue, type LetterDay } from './letters'
import { setPreference, usePreferences } from './preferences'
import { postponeStarPrompt } from './star-prompt'

export type DueLetter = { letter: LetterDay | { year: number }; use: Milestones; today: string }

// The year whose letter is still to be opened, whatever day the next of the others is asked for.
function unreadYear(today: string): number | null {
  const year = letterYear(today)
  return year !== null && usePreferences.getState().letters.yearRead < year ? year : null
}

export const letterRead = ({ letter }: DueLetter, { read, yearRead }: { read: number; yearRead: number }): boolean =>
  typeof letter === 'number' ? read >= letter : yearRead >= letter.year

// Undefined until the host is there to ask; null where its core is from before letters.
const milestonesRpc = (state: CoreState) => state.connection !== 'connected' || !state.rpc ? undefined : state.rpc.features.includes('milestones') ? state.rpc : null

// The letter waiting today, or undefined until that is known. Asks core only from the day one may be due, and of several computers
// goes by the one used longest.
export function useDueLetter(): DueLetter | null | undefined {
  const hosts = useHosts(milestonesRpc)
  const [due, setDue] = useState<DueLetter | null | undefined>(() => {
    const today = dayKey(new Date())
    return usePreferences.getState().letters.askOn > today && unreadYear(today) === null ? null : undefined
  })
  useEffect(() => {
    const today = dayKey(new Date())
    const rpcs = hosts.flatMap(({ value }) => value ? [value] : [])
    const year = unreadYear(today)
    if (usePreferences.getState().letters.askOn > today && year === null) return
    if (rpcs.length === 0) {
      if (hosts.every(({ value }) => value === null)) setDue(null)
      return
    }
    let live = true
    void Promise.allSettled(rpcs.map((rpc) => rpc.call('milestones.get', {}))).then((replies) => {
      const [first, ...others] = replies.flatMap((reply) => reply.status === 'fulfilled' ? [reply.value] : [])
      if (!live) return
      if (!first) { setDue(null); return }
      const use = others.reduce((longest, next) => next.startedAt < longest.startedAt ? next : longest, first)
      const { letters } = usePreferences.getState()
      const plan = planLetter(use, letters.read, today)
      if (plan.askOn !== letters.askOn) setPreference('letters', { ...letters, askOn: plan.askOn })
      const letter = plan.due ?? (year !== null && yearLetterDue(use, year) ? { year } : null)
      setDue(letter === null ? null : { letter, use, today })
    })
    return () => { live = false }
  }, [hosts])
  return due
}

export function markLetterRead(letter: DueLetter['letter']): void {
  setPreference('letters', { ...usePreferences.getState().letters, ...(typeof letter === 'number' ? { read: letter } : { yearRead: letter.year }) })
  // Nor is a star asked for on the day a letter is opened.
  postponeStarPrompt()
}
