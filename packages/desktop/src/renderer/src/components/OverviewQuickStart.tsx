import { useMemo, useState, type KeyboardEvent } from 'react'
import { openOverviewChat, useCore, useHostKey } from '../core-store'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { t } from '../i18n'
import { leaveOverview } from '../overview-leave'
import { defaultStartAgent, startableAgents, startWithAgent } from '../quick-start'
import { AgentAvatar } from './AgentAvatar'
import { ChatPicker } from './ChatPicker'
import { RowHostMark } from './HostMark'
import { EnterIcon } from './icons'

// More than this many are quicker found by name.
const LISTED_AGENTS = 8

// A new conversation with one of the user's own agents, from its first message: everything else is
// as the agent has it. large: with nothing in the stream, it is what the page is about.
export function OverviewQuickStart({ large }: { large: boolean }) {
  const host = useHostKey()
  const connected = useCore((s) => s.connection === 'connected' && s.rpc !== null)
  const supported = useCore((s) => s.rpc?.features.includes('agent-profiles') ?? false)
  const unread = useCore((s) => s.agentProfilesUnavailable)
  const profiles = useCore((s) => s.agentProfiles)
  const pinned = useHostPreferences((s) => s.pinnedAgentIds)
  const last = useHostPreferences((s) => s.overviewAgentId)
  const offered = useMemo(() => startableAgents(profiles, pinned), [profiles, pinned])
  const agent = defaultStartAgent(offered, last)
  const [text, setText] = useState('')
  const [starting, setStarting] = useState(false)
  // A core without saved agents has nothing to start here.
  if (connected && !supported) return null
  if (connected && !unread && !agent) return (
    <div className="overview-start-none">
      <p>{t('OverviewStream.noAgents')}</p>
      <button type="button" className="button" onClick={() => leaveOverview({ to: 'newAgent', host })}>{t('OverviewStream.createAgent')}</button>
    </div>
  )
  const reason = !connected ? t('OverviewStream.startNotConnected') : unread ? t('OverviewStream.startUnread') : null
  const start = async () => {
    const message = text.trim()
    if (!message || !agent || reason || starting) return
    setStarting(true)
    try {
      if (!await startWithAgent(host, agent.id, message, openOverviewChat)) return
      setHostPreference(host, 'overviewAgentId', agent.id)
      setText('')
    } finally {
      setStarting(false)
    }
  }
  // The Enter that takes a word from an input method is not the one that starts it.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
  }
  return (
    <form className="overview-start" data-large={large || undefined} aria-busy={starting} onSubmit={(event) => { event.preventDefault(); void start() }}>
      {agent && <ChatPicker label={t('OverviewStream.startWith')} value={agent.id} placeholder={agent.name} placement="below" size="large" disabled={starting}
        options={offered.map((each) => ({ value: each.id, label: each.name, description: each.description || undefined, icon: <AgentAvatar id={each.id} /> }))}
        search={offered.length > LISTED_AGENTS ? { label: t('OverviewStream.findAgent'), empty: t('OverviewStream.noAgentFound') } : undefined}
        onChange={(id) => setHostPreference(host, 'overviewAgentId', id)} />}
      <input value={text} autoComplete="off" readOnly={starting} disabled={reason !== null} aria-label={t('OverviewStream.startMessage')}
        placeholder={reason ?? t('OverviewStream.startPlaceholder', { name: agent?.name ?? '' })} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} />
      <RowHostMark />
      <button type="submit" aria-label={t('OverviewStream.start')} disabled={reason !== null || starting || !text.trim()}><EnterIcon /></button>
    </form>
  )
}
