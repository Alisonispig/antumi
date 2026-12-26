import { MAX_ACP_AGENT_ARGS, MAX_ACP_AGENT_ENV, type AcpAgent, type AcpAgentTest } from '@antumi/protocol'
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ACP_AGENTS_FEATURE, currentAcpAgents, loadAcpAgents, removeAcpAgent } from '../acp-agents'
import { acpAgentDraftOf, acpAgentInput, acpAgentProblems, acpAgentSavable, acpAgentTestable, acpAgentTestInput, argRow, envRow, moved, newAcpAgentDraft, type AcpAgentDraft, type AcpEnvRow } from '../acp-agent-draft'
import { readAcpAgentIcon, type AcpIconProblem } from '../acp-agent-icon'
import { askConfirm } from '../confirm-dialog'
import { useCore, useHostKey, usePerform } from '../core-store'
import { useHostPlace } from '../host-place'
import { t } from '../i18n'
import { AcpAgentIcon } from './ConversationAgentIcon'
import { ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, CloseIcon, PlusIcon } from './icons'
import { ProblemDetail } from './ProblemDetail'
import { StatusDot } from './RowStatus'
import { SettingsRow, Toggle } from './SettingsControls'

// The agents the user added by their command, among the ones found here (Settings → 外部智能体).
// left: the form just closed, by its agent, whose button takes the keyboard back.
export function AcpAgentGroup({ onOpen, left }: { onOpen: (draft: AcpAgentDraft) => void; left: Pick<AcpAgentDraft, 'id'> | null }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const supported = useCore((s) => s.rpc?.features.includes(ACP_AGENTS_FEATURE) ?? false)
  const all = useCore((s) => s.acpAgents)
  const error = useCore((s) => s.acpAgentsError)
  const [busy, setBusy] = useState<string | null>(null)
  if (!supported) return null
  const agents = currentAcpAgents(all)
  const edit = async (agent: AcpAgent) => {
    setBusy(agent.id)
    const config = await perform((rpc) => rpc.call('acpAgents.config', { id: agent.id }))
    setBusy(null)
    if (config) onOpen(acpAgentDraftOf(config))
  }
  const remove = async (agent: AcpAgent) => {
    if (!await askConfirm({ title: t('AcpAgents.removeTitle', { name: agent.name }), message: t('AcpAgents.removeWarning'), confirm: t('ChatCommandSettings.delete'), danger: true })) return
    setBusy(agent.id)
    await removeAcpAgent(host, agent.id)
    setBusy(null)
  }
  return (
    <div className="agent-group">
      <div className="agent-group-head acp-agent-group-head">
        <span className="agent-group-title">{t('AcpAgents.title')}</span>
        {agents.length > 0 && <span className="agent-list-count">{agents.length}</span>}
        <button type="button" className="button ghost agent-list-refresh" disabled={error !== null} autoFocus={left?.id === null} onClick={() => onOpen(newAcpAgentDraft())}><PlusIcon />{t('AcpAgents.add')}</button>
      </div>
      <p className="settings-row-description agent-list-note">{t('AcpAgents.hint')}</p>
      {error !== null && (
        <p className="settings-note warning" role="alert">
          {t('AcpAgents.listFailed')}
          <ProblemDetail summary={t('AcpAgents.listFailed')} detail={error} />
          <button type="button" className="button" onClick={() => void loadAcpAgents(host)}>{t('AcpAgents.retry')}</button>
        </p>
      )}
      {agents.map((agent) => (
        <div key={agent.id} className="agent-item">
          <div className="agent-item-main acp-agent-row">
            <span className="agent-row-icon" aria-hidden="true"><AcpAgentIcon agent={agent} /></span>
            <div className="agent-item-text">
              <div className="agent-row-head">
                <span className="settings-row-label" title={agent.name}>{agent.name}</span>
                {agent.messageOnly && <span className="agent-row-pill">{t('AcpAgents.messageOnlyPill')}</span>}
              </div>
              <StatusDot status={agent.status === 'missing' ? { level: 'warning', text: t('AcpAgents.commandMissing', at) } : { level: 'ok', text: t('AcpAgents.ready') }} />
            </div>
            <div className="agent-item-actions">
              <button type="button" className="button ghost" disabled={busy !== null} autoFocus={left?.id === agent.id} aria-label={t('AcpAgents.editNamed', { name: agent.name })} onClick={() => void edit(agent)}>{t('SkillsSettingsSection.edit')}</button>
              <button type="button" className="button ghost" disabled={busy !== null} aria-label={t('AcpAgents.removeNamed', { name: agent.name })} onClick={() => void remove(agent)}>{t('ChatCommandSettings.delete')}</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

const ICON_PROBLEM = (problem: AcpIconProblem) => problem === 'type' ? t('AcpAgents.iconType') : problem === 'size' ? t('AcpAgents.iconSize') : t('AcpAgents.iconUnreadable')

type Testing = 'running' | AcpAgentTest | null

export function AcpAgentForm({ initial, onDone }: { initial: AcpAgentDraft; onDone: () => void }) {
  const at = useHostPlace()
  const perform = usePerform()
  const windows = useCore((s) => s.rpc?.home?.windows ?? false)
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState<Testing>(null)
  const [iconProblem, setIconProblem] = useState<AcpIconProblem | null>(null)
  // A row just added takes the keyboard.
  const [focusKey, setFocusKey] = useState<number | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const tests = useRef(0)
  const commandHint = useId()
  useLayoutEffect(() => { form.current?.closest('.settings-content')?.scrollTo({ top: 0 }) }, [])
  const set = (patch: Partial<AcpAgentDraft>) => setDraft((current) => ({ ...current, ...patch }))
  // What a test said, or is about to, is of the command as it was.
  const setRun = (patch: Partial<Pick<AcpAgentDraft, 'command' | 'args' | 'env'>>) => { tests.current++; setTesting(null); set(patch) }
  const setEnv = (key: number, patch: Partial<AcpEnvRow>) => setRun({ env: draft.env.map((row) => row.key === key ? { ...row, ...patch } : row) })
  const problems = acpAgentProblems(draft, windows)
  const pickIcon = async (picked: File | undefined) => {
    if (!picked) return
    const read = await readAcpAgentIcon(picked)
    if ('problem' in read) return setIconProblem(read.problem)
    setIconProblem(null)
    set({ icon: read.icon })
  }
  const test = async () => {
    const run = ++tests.current
    setTesting('running')
    const result = await perform((rpc) => rpc.call('acpAgents.test', acpAgentTestInput(draft)))
    if (run === tests.current) setTesting(result)
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !acpAgentSavable(draft, windows)) return
    setSaving(true)
    const saved = await perform((rpc) => rpc.call('acpAgents.save', acpAgentInput(draft)))
    setSaving(false)
    if (saved) onDone()
  }
  return (
    <form ref={form} className="chat-command-form provider-settings-form acp-agent-form" onSubmit={(event) => void save(event)}>
      <div className="settings-section-toolbar provider-form-heading">
        <div><button type="button" className="link-button" onClick={onDone}><ArrowLeftIcon />{t('AcpAgents.back')}</button><h3>{initial.id === null ? t('AcpAgents.addTitle') : initial.name}</h3></div>
      </div>
      <p className="settings-row-description">{t('AcpAgents.formHint', at)}</p>
      <label className="chat-command-field">
        <span>{t('AcpAgents.name')}</span>
        <input className="input" value={draft.name} maxLength={60} autoFocus={initial.id === null} onChange={(event) => set({ name: event.target.value })} />
      </label>
      <div className="chat-command-field">
        <span>{t('AcpAgents.icon')}</span>
        <div className="acp-agent-icon-field">
          <span className="agent-row-icon" aria-hidden="true"><AcpAgentIcon agent={draft} /></span>
          <button type="button" className="button" onClick={() => file.current?.click()}>{draft.icon ? t('AcpAgents.replaceIcon') : t('AcpAgents.chooseIcon')}</button>
          {draft.icon && <button type="button" className="button ghost" onClick={() => { setIconProblem(null); set({ icon: null }) }}>{t('AcpAgents.removeIcon')}</button>}
          <input ref={file} type="file" accept="image/png,image/svg+xml" hidden aria-label={t('AcpAgents.icon')} onChange={(event) => { void pickIcon(event.target.files?.[0]); event.target.value = '' }} />
        </div>
        {iconProblem ? <span className="chat-command-hint warning" role="alert">{ICON_PROBLEM(iconProblem)}</span> : <span className="chat-command-hint">{t('AcpAgents.iconHint')}</span>}
      </div>
      <section className="provider-form-section">
        <div className="provider-form-section-head"><h4>{t('AcpAgents.launch')}</h4></div>
        <label className="chat-command-field">
          <span>{t('AcpAgents.command')}</span>
          <input className="input mono" value={draft.command} maxLength={4096} aria-invalid={problems.command === 'relative' || undefined} aria-describedby={commandHint} onChange={(event) => setRun({ command: event.target.value })} placeholder="my-agent" spellCheck={false} />
          <span id={commandHint} className={`chat-command-hint${problems.command ? ' warning' : ''}`}>{problems.command === 'relative' ? t('AcpAgents.commandRelative') : problems.command === 'line' ? t('AcpAgents.commandLine') : t('AcpAgents.commandHint')}</span>
        </label>
        <div className="chat-command-field">
          <span>{t('AcpAgents.args')}</span>
          {draft.args.map((arg, index) => (
            <span key={arg.key} className="acp-agent-arg">
              <input className="input mono" value={arg.value} maxLength={8192} autoFocus={arg.key === focusKey} spellCheck={false} aria-label={t('AcpAgents.arg', { index: index + 1 })}
                onChange={(event) => setRun({ args: draft.args.map((each) => each.key === arg.key ? { ...each, value: event.target.value } : each) })} />
              <button type="button" className="icon-button" disabled={index === 0} aria-label={t('AcpAgents.moveArgUp', { index: index + 1 })} title={t('AcpAgents.moveArgUp', { index: index + 1 })} onClick={() => setRun({ args: moved(draft.args, index, -1) })}><ArrowUpIcon /></button>
              <button type="button" className="icon-button" disabled={index === draft.args.length - 1} aria-label={t('AcpAgents.moveArgDown', { index: index + 1 })} title={t('AcpAgents.moveArgDown', { index: index + 1 })} onClick={() => setRun({ args: moved(draft.args, index, 1) })}><ArrowDownIcon /></button>
              <button type="button" className="icon-button" aria-label={t('AcpAgents.removeArg', { index: index + 1 })} title={t('AcpAgents.removeArg', { index: index + 1 })} onClick={() => setRun({ args: draft.args.filter((each) => each.key !== arg.key) })}><CloseIcon /></button>
            </span>
          ))}
          {draft.args.length < MAX_ACP_AGENT_ARGS && <span><button type="button" className="button ghost" onClick={() => { const row = argRow(); setFocusKey(row.key); setRun({ args: [...draft.args, row] }) }}>{t('AcpAgents.addArg')}</button></span>}
          <span className="chat-command-hint">{t('AcpAgents.argsHint')}</span>
        </div>
        <div className="chat-command-field">
          <span>{t('AcpAgents.env')}</span>
          {draft.env.map((row) => {
            const problem = problems.env.get(row.key)
            return (
              <div key={row.key} className="chat-command-field">
                <span className="mcp-secret">
                  <input className="input mono" value={row.name} maxLength={200} disabled={row.stored} autoFocus={row.key === focusKey} aria-invalid={problem !== undefined || undefined} placeholder="API_KEY" spellCheck={false} aria-label={t('AcpAgents.envName')} onChange={(event) => setEnv(row.key, { name: event.target.value })} />
                  <input className="input mono" type="password" autoComplete="new-password" value={row.value} maxLength={32768} placeholder={row.stored ? t('AcpAgents.envStored') : t('AcpAgents.envValue')} aria-label={t('AcpAgents.envValueOf', { name: row.name || t('AcpAgents.env') })} onChange={(event) => setEnv(row.key, { value: event.target.value })} />
                  <button type="button" className="button ghost" aria-label={t('AcpAgents.removeEnvNamed', { name: row.name || t('AcpAgents.env') })} onClick={() => setRun({ env: draft.env.filter((each) => each.key !== row.key) })}>{row.stored ? t('AcpAgents.clearEnv') : t('AcpAgents.removeEnv')}</button>
                </span>
                {problem && <span className="chat-command-hint warning" role="alert">{problem === 'name' ? t('AcpAgents.envBadName') : t('AcpAgents.envDuplicate')}</span>}
              </div>
            )
          })}
          {draft.env.length < MAX_ACP_AGENT_ENV && <span><button type="button" className="button ghost" onClick={() => { const row = envRow(); setFocusKey(row.key); setRun({ env: [...draft.env, row] }) }}>{t('AcpAgents.addEnv')}</button></span>}
          <span className="chat-command-hint">{t('AcpAgents.envHint', at)}</span>
        </div>
      </section>
      <section className="provider-form-section">
        <SettingsRow label={t('AcpAgents.messageOnly')} description={t('AcpAgents.messageOnlyHint')} control={(labelId) => <Toggle labelId={labelId} checked={draft.messageOnly} onChange={(messageOnly) => set({ messageOnly })} />} />
      </section>
      {testing && <TestResult testing={testing} command={draft.command.trim()} />}
      <div className="chat-command-actions provider-form-actions">
        <button type="button" className="button acp-agent-test" disabled={testing === 'running' || !acpAgentTestable(draft, windows)} onClick={() => void test()}>{testing === 'running' ? t('AcpAgents.testing') : t('McpSettingsSection.testConnection')}</button>
        <button type="button" className="button ghost" onClick={onDone}>{t('ChatCommandSettings.cancel')}</button>
        <button type="submit" className="button primary" disabled={saving || !acpAgentSavable(draft, windows)}>{saving ? t('McpSettingsSection.saving') : t('SkillsSettingsSection.save')}</button>
      </div>
    </form>
  )
}

function failureText(result: Extract<AcpAgentTest, { ok: false }>, command: string): string {
  switch (result.reason) {
    case 'not-found': return t('AcpAgents.testNotFound', { command })
    case 'exited': return typeof result.exitCode === 'number' ? t('AcpAgents.testExited', { code: result.exitCode }) : t('AcpAgents.testKilled')
    case 'timeout': return t('AcpAgents.testTimeout')
    case 'not-acp': return t('AcpAgents.testNotAcp')
    case 'failed': return t('AcpAgents.testFailed')
  }
}

function TestResult({ testing, command }: { testing: 'running' | AcpAgentTest; command: string }) {
  const box = useRef<HTMLDivElement>(null)
  // The button is pinned to the foot of the page, the answer may be under it.
  useLayoutEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [testing])
  if (testing === 'running') return <div ref={box} className="acp-agent-test-result"><StatusDot status={{ level: 'progress', text: t('AcpAgents.testRunning') }} /></div>
  if (!testing.ok) return (
    <div ref={box} className="acp-agent-test-result">
      <StatusDot status={{ level: 'danger', text: failureText(testing, command) }} />
      {testing.detail && <details className="agent-cli-details"><summary>{t('AcpAgents.testDetail')}</summary><pre className="git-problem-output">{testing.detail}</pre></details>}
    </div>
  )
  const reported = [testing.name, testing.version].filter(Boolean).join(' ')
  return (
    <div ref={box} className="acp-agent-test-result">
      <StatusDot status={{ level: 'ok', text: reported ? t('AcpAgents.testOkNamed', { name: reported }) : t('AcpAgents.testOk') }} />
      <p className="settings-row-description">{testing.canResume ? t('AcpAgents.testCanResume') : t('AcpAgents.testCannotResume')}</p>
      <p className="settings-row-description">{testing.images ? t('AcpAgents.testImages') : t('AcpAgents.testNoImages')}</p>
    </div>
  )
}
