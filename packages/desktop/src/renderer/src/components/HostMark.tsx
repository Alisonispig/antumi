import { PROJECT_COLORS, type ProjectColor } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { hostName, useHostLinks, useInterruptedHosts, useSeveralHosts } from '../host-links'
import { useHostKey } from '../host-scope'
import { hostKeys } from '../hosts'
import { t, useLocale } from '../i18n'
import { defaultProjectColor } from '../project-colors'
import './host-mark.css'

// A host keeps its colour as others come and go, unless one before it has the same.
export function hostColor(host: HostKey): ProjectColor {
  const taken = new Set<ProjectColor>()
  for (const key of hostKeys()) {
    const first = PROJECT_COLORS.indexOf(defaultProjectColor(key))
    const free = PROJECT_COLORS.findIndex((_, step) => !taken.has(PROJECT_COLORS[(first + step) % PROJECT_COLORS.length] ?? 'blue'))
    const color = PROJECT_COLORS[(first + Math.max(0, free)) % PROJECT_COLORS.length] ?? 'blue'
    if (key === host) return color
    taken.add(color)
  }
  return defaultProjectColor(host)
}

// Which computer something is on, in the line of what else is said of it. Only where there are
// several: with one there is nothing to tell apart.
export function HostMark({ host }: { host?: HostKey }) {
  const shown = useHostKey(host)
  const interrupted = useInterruptedHosts()(shown)
  return useSeveralHosts() ? <Mark host={shown} interrupted={interrupted} /> : null
}

// As HostMark, for a list that asked once for all its rows whether there are several. `interrupted`:
// the host is out of reach, and what is shown is what it last said.
export function Mark({ host, interrupted = false }: { host?: HostKey; interrupted?: boolean }) {
  const shown = useHostKey(host)
  useHostLinks((links) => links[shown]?.name)
  useLocale((state) => state.language)
  const name = hostName(shown)
  return <span className="host-mark" data-project-color={hostColor(shown)} data-interrupted={interrupted || undefined} title={name}><span className="host-mark-dot" aria-hidden="true" /><span className="host-mark-name">{name}</span>{interrupted && <span className="host-mark-state">{t('HostMark.interrupted')}</span>}</span>
}
