import { useLayoutEffect, useRef } from 'react'
import { useAnsweredRows } from '../answered-rows'
import { closeBringOutcome, useBringOver, useBringSources } from '../bring-over-controller'
import { refreshAttentionSummaries, useCore, useHostKey, useOverview } from '../core-store'
import { canOpenOverviewWindow, openOverviewWindow } from '../desktop-bridge'
import { HostScope, useHostKeys, useHosts } from '../host-scope'
import { useHostPlace } from '../host-place'
import type { CoreState } from '../host-store'
import { t, tr } from '../i18n'
import { agoText, chatDayAndTime, dayWithWeekday } from '../labels'
import type { HostRow, Overview } from '../overview'
import { leaveOverview } from '../overview-leave'
import { rowChat, streamRows } from '../overview-stream'
import { inOverviewWindow } from '../overview-window-kind'
import { usePreferences } from '../preferences'
import { scheduleTime } from '../schedules'
import { setOverviewScroll, showError, useWindow } from '../window-store'
import { BringOverButton, BringOverList, BringOverOutcome, bringOutcomeTitle } from './BringOver'
import { SupportActions } from './ContactAuthor'
import { HostMark, RowHostMark } from './HostMark'
import { EachHost, FrontScope, NewScope } from './HostScopes'
import { CheckIcon, PopOutIcon } from './icons'
import { OverviewChatDialog } from './OverviewChatDialog'
import { FoldedPanel, Panel } from './OverviewPanel'
import { OverviewQuickStart } from './OverviewQuickStart'
import { OverviewGroup, useOpenRow, useRowKeys } from './OverviewStream'
import { OverviewTimeline } from './OverviewTimeline'
import { OverviewTodos } from './OverviewTodos'
import { OverviewWho, useRowActivity } from './OverviewWho'
import { WorkingSummary } from './WorkingSummary'
import './overview-view.css'

// Before there is any work here, the work done elsewhere, to bring over. Not while the setup guide
// offers the same.
function BringOverPanel() {
  const at = useHostPlace()
  const host = useHostKey()
  const blank = useCore((s) => Object.keys(s.tasks).length === 0 && Object.keys(s.conversations).length === 0)
  const guiding = usePreferences((s) => s.setup.status === 'active')
  const sources = useBringSources(blank && !guiding)
  const { outcome } = useBringOver()
  if (guiding) return null
  if (outcome) return (
    <Panel title={bringOutcomeTitle(outcome)}>
      <div className="overview-bring-over"><BringOverOutcome outcome={outcome} guided={false} onOpen={(id) => leaveOverview({ to: 'chat', id })} /></div>
      <button type="button" className="button" onClick={() => closeBringOutcome(host)}>{t('BringOver.close')}</button>
    </Panel>
  )
  if (!sources?.length) return null
  return (
    <Panel title={t('BringOver.title')}>
      <div className="overview-bring-over">
        <p>{t('BringOver.found', at)}</p>
        <BringOverList sources={sources} />
      </div>
      <BringOverButton sources={sources} className="button primary" />
    </Panel>
  )
}

const reachedAndRead = (s: CoreState): boolean => s.connection === 'connected' && !s.attentionSummaryLoading && !s.attentionSummaryError && s.attentionSummaryMode !== null

// Beside another that answers, one that never did has nothing here to be out of date: the bars tell of it.
const neverAnswered = (s: CoreState): boolean => s.connection !== 'connected' && s.attentionSummaryMode === null

// How current what a host has here is; nothing while it is.
function HostReading({ empty }: { empty: boolean }) {
  const host = useHostKey()
  const connected = useCore((s) => s.connection === 'connected')
  const loading = useCore((s) => s.attentionSummaryLoading)
  const mode = useCore((s) => s.attentionSummaryMode)
  const error = useCore((s) => s.attentionSummaryError)
  const unheard = useCore(neverAnswered)
  const others = useHostKeys().length > 1
  if (unheard && others) return null
  return (
    <>
      {!connected && <p className="attention-notice muted" role="status"><HostMark />{tr('OverviewView.notConnectedToCoreItemsAreNotUp', { value1: !empty ? t('OverviewView.showingTheLatestReceivedInformation') : t('OverviewView.workOverviewAppearsAfterConnecting') })}</p>}
      {connected && loading && <p className="attention-notice muted" role="status"><HostMark />{t('OverviewView.loadingPendingItems')}</p>}
      {mode === 'limited' && <p className="attention-notice muted"><HostMark />{t('OverviewView.currentCoreProvidesIncompleteTaskChatDetails')}</p>}
      {error && <div className="attention-notice attention-error" role="alert">
        <div><HostMark />{tr('OverviewView.chatSummariesFailedToLoadItemsMayBe', { value1: <span className="muted">{error}</span> })}</div>
        <button type="button" className="button ghost" disabled={!connected || loading} onClick={() => void refreshAttentionSummaries(host)}>{t('ChatContextMenu.retry')}</button><SupportActions error={error} />
      </div>}
    </>
  )
}

// Someone at work, to look in on: nothing here waits on the user.
function RunningRow({ row }: { row: HostRow }) {
  const activity = useRowActivity(row)
  const open = useOpenRow(row)
  return (
    <li>
      <button type="button" className="overview-run" data-chat={rowChat(row) ?? undefined} aria-label={t('OverviewView.open', { value1: row.title })} onClick={open}>
        <OverviewWho row={row} glyph="running" state={t('OverviewView.running')} />
        <span className="overview-run-main">
          <span className="overview-run-title" title={row.title}>{row.title}</span>
          {activity ? <WorkingSummary activity={activity} /> : <span className="overview-run-idle">{row.detail || t('OverviewView.starting')}</span>}
        </span>
        <span className="overview-run-end">
          <time className="overview-time" dateTime={new Date(row.at).toISOString()} title={chatDayAndTime(row.at)}>{agoText(row.at)}</time>
          <RowHostMark />
        </span>
      </button>
    </li>
  )
}

function Running({ rows }: { rows: readonly HostRow[] }) {
  return (
    <Panel title={t('ChatTodos.inProgress')} count={rows.length}>
      {rows.length === 0 ? <p className="overview-side-empty">{t('OverviewStream.nothingRunning')}</p>
        : <ul className="overview-runs">{rows.map((row) => <HostScope key={`${row.host} ${row.key}`} host={row.host}><RunningRow row={row} /></HostScope>)}</ul>}
    </Panel>
  )
}

// What comes up next in a word, for the fold: the next thing due, else how much waits for something.
function nextHint(next: Overview['next'], now: number): string | undefined {
  const due = next.byTime[0] ?? next.later[0]
  return due ? t('OverviewView.next', { value1: scheduleTime(due.at, now) })
    : next.byCondition.length > 0 ? t('OverviewView.waitingForConditions', { value1: next.byCondition.length }) : undefined
}

export function OverviewView() {
  const data = useOverview()
  const read = useHosts(reachedAndRead)
  const unheard = useHosts(neverAnswered)
  const reached = read.some(({ value }) => value) && read.every(({ value }, index) => value || unheard[index]?.value)
  const { answered, answerOf } = useAnsweredRows(data)
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = useWindow.getState().overviewScroll
  }, [])
  useRowKeys()
  const now = Date.now()
  const { counts } = data
  const mine = streamRows(data.mine, answered, 'mine')
  const unread = streamRows(data.unread, answered, 'unread')
  const quiet = mine.length === 0 && unread.length === 0
  const empty = Object.values(counts).every((count) => count === 0)
  const summary = [
    dayWithWeekday(new Date(now)),
    counts.mine > 0 && t('OverviewStream.waiting', { count: counts.mine }),
    counts.unread > 0 && t('RequestPopup.newReplies', { count: counts.unread }),
    counts.running > 0 && t('OverviewStream.running', { count: counts.running })
  ].filter(Boolean).join(' · ')
  return (
    <section ref={page} className="worktrees-page overview-page" aria-label={t('OverviewEntry.overview_1276')} onScroll={(event) => setOverviewScroll(event.currentTarget.scrollTop)}>
      <header className="worktrees-header">
        <div className="worktrees-heading">
          <h2>{t('OverviewEntry.overview_1276')}</h2>
          <p className="muted">{summary}</p>
        </div>
        {canOpenOverviewWindow() && !inOverviewWindow() && <button type="button" className="tool-button" aria-label={t('OverviewStream.ownWindow')} data-tooltip={t('OverviewStream.ownWindow')}
          onClick={() => void openOverviewWindow().then((opened) => { if (!opened) showError(t('PanelWindow.openFailed')) })}><PopOutIcon /></button>}
      </header>
      <EachHost><HostReading empty={empty} /></EachHost>
      {/* What the user acts on, and beside it what goes on without them. */}
      <div className="overview-columns">
        <div className="overview-stream" data-quiet={quiet || undefined}>
          {quiet && reached && <>
            {empty && <FrontScope><BringOverPanel /></FrontScope>}
            <div className="overview-quiet">
              <span className="overview-quiet-mark" aria-hidden="true"><CheckIcon /></span>
              <h3>{t('OverviewStream.nothingWaiting')}</h3>
              <p className="muted">{empty ? t('OverviewView.noWorkInProgress') : t('OverviewStream.nothingWaitingHint')}</p>
            </div>
          </>}
          <NewScope key="start"><OverviewQuickStart large={quiet} /></NewScope>
          <OverviewGroup title={t('OverviewView.waitingOnMe')} count={counts.mine} rows={mine} section="mine" answerOf={answerOf} />
          <OverviewGroup title={t('OverviewStream.newReplies')} count={counts.unread} rows={unread} section="unread" answerOf={answerOf} />
          {!quiet && <p className="overview-keys">{tr('OverviewStream.keys', { kbd: (key) => <kbd>{key}</kbd> })}</p>}
        </div>
        <aside className="overview-side" aria-label={t('OverviewStream.aside')}>
          {!empty && <Running rows={data.running} />}
          {counts.next > 0 && <FoldedPanel fold="next" title={t('OverviewView.upNext')} count={counts.next} hint={nextHint(data.next, now)}><OverviewTimeline next={data.next} now={now} /></FoldedPanel>}
          <OverviewTodos now={now} />
        </aside>
      </div>
      <OverviewChatDialog mine={data.mine} />
    </section>
  )
}
