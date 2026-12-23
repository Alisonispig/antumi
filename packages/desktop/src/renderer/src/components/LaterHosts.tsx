import type { ReactNode } from 'react'
import type { HostKey } from '../../../shared/backend-location'
import { setAwakeMode, useCore, useHostKey } from '../core-store'
import { useInterruptedHosts } from '../host-links'
import { HostScope, useHosts } from '../host-scope'
import { t } from '../i18n'
import { useLaterView, type useLaterHosts } from '../later-list'
import { HostFilterPicker } from './HostFilterPicker'
import { HostMark, Mark } from './HostMark'
import './later-hosts.css'

type LaterHosts = ReturnType<typeof useLaterHosts>

// Which computers' routines and reservations are listed, and how; nothing where there is one.
export function LaterHostTools({ of: { several, hosts, kept, byHost } }: { of: LaterHosts }) {
  if (!several) return null
  return <div className="later-tools">
    <HostFilterPicker hosts={hosts} value={kept} onChange={(host) => useLaterView.setState({ host })} />
    <button type="button" className="task-board-chip" aria-pressed={byHost} onClick={() => useLaterView.setState({ byHost: !byHost })}>{t('LaterHosts.groupByComputer')}</button>
  </div>
}

export function LaterHostHeading({ host, count }: { host: HostKey; count: number }) {
  const interrupted = useInterruptedHosts()
  return <h4 className="later-host-heading"><Mark host={host} interrupted={interrupted(host)} /><span className="count">{count}</span></h4>
}

// What unattended runs may do is set on each computer. Said once where they agree.
export function LaterPermissions({ hosts, children }: { hosts: readonly HostKey[]; children: ReactNode }) {
  const rules = useHosts((s) => `${s.chatSettings?.unattendedMode ?? 'acceptEdits'} ${s.rpc?.features.includes('unattended-allowed') ?? false}`)
  const [first, ...others] = hosts
  if (!first) return null
  const ruleOf = (host: HostKey) => rules.find((each) => each.host === host)?.value
  if (others.every((host) => ruleOf(host) === ruleOf(first))) return <HostScope host={first}>{children}</HostScope>
  return hosts.map((host) => <HostScope key={host} host={host}><span className="later-permission"><HostMark />{children}</span></HostScope>)
}

// A computer that sleeps runs nothing: said of each that may, with the switch that keeps it awake.
export function AwakeNotice({ mode, children }: { mode: 'auto' | 'on'; children: (link: (text: ReactNode) => ReactNode) => ReactNode }) {
  const host = useHostKey()
  const awake = useCore((s) => s.awake)
  const interrupted = useInterruptedHosts()(host)
  if (!awake || interrupted || (mode === 'on' ? awake.mode === 'on' : awake.mode !== 'off')) return null
  return <p className="routines-notice" role="note"><HostMark />{children((text) => <button type="button" className="link-button" onClick={() => void setAwakeMode(host, mode)}>{text}</button>)}</p>
}
