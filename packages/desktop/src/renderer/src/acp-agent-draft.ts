import { acpCommandProblem, type AcpAgentConfig, type AcpAgentEnvInput, type AcpAgentInput, type AcpAgentTestInput } from '@antumi/protocol'

// What the form of an agent of the user's holds. Rows have keys of their own: two may be alike, and
// they move.
export type AcpArgRow = { key: number; value: string }
// stored: core has a value for it, which is never sent here; an empty field then keeps it.
export type AcpEnvRow = { key: number; name: string; value: string; stored: boolean }
export type AcpAgentDraft = {
  id: string | null
  name: string
  icon: string | null
  command: string
  args: readonly AcpArgRow[]
  env: readonly AcpEnvRow[]
  messageOnly: boolean
}

let rowKey = 0
export const argRow = (value = ''): AcpArgRow => ({ key: ++rowKey, value })
export const envRow = (name = '', stored = false): AcpEnvRow => ({ key: ++rowKey, name, value: '', stored })

export const newAcpAgentDraft = (): AcpAgentDraft => ({ id: null, name: '', icon: null, command: '', args: [], env: [], messageOnly: false })

export function acpAgentDraftOf({ id, name, icon, command, args, env, messageOnly }: AcpAgentConfig): AcpAgentDraft {
  return { id, name, icon, command, messageOnly, args: args.map((value) => argRow(value)), env: env.map((variable) => envRow(variable, true)) }
}

// A row nothing was written in is no variable yet.
const written = (env: readonly AcpEnvRow[]) => env.filter(({ name, value }) => name.trim() !== '' || value !== '')

function envInput(env: readonly AcpEnvRow[]): AcpAgentEnvInput[] {
  return written(env).map(({ name, value, stored }) => ({ name: name.trim(), ...(stored && value === '' ? {} : { value }) }))
}

// Arguments go as they stand, spaces and empty ones too: nothing splits or trims them on the way.
export function acpAgentTestInput({ id, command, args, env }: AcpAgentDraft): AcpAgentTestInput {
  return { ...(id ? { id } : {}), command: command.trim(), args: args.map(({ value }) => value), env: envInput(env) }
}

export function acpAgentInput(draft: AcpAgentDraft): AcpAgentInput {
  return { ...acpAgentTestInput(draft), name: draft.name.trim(), icon: draft.icon, messageOnly: draft.messageOnly }
}

export type AcpAgentProblems = {
  // line: more than one word that is no path, so arguments were likely written along with it. It is
  // only pointed out: a program may be called that.
  command: 'relative' | 'line' | null
  env: ReadonlyMap<number, 'name' | 'duplicate'>
}

export function acpAgentProblems({ command, env }: Pick<AcpAgentDraft, 'command' | 'env'>, windows: boolean): AcpAgentProblems {
  const typed = command.trim()
  const rows = new Map<number, 'name' | 'duplicate'>()
  const seen = new Set<string>()
  for (const { key, name } of written(env)) {
    // Windows takes PATH and Path for one variable.
    const same = windows ? name.trim().toUpperCase() : name.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim())) rows.set(key, 'name')
    else if (seen.has(same)) rows.set(key, 'duplicate')
    seen.add(same)
  }
  const absolute = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(typed)
  const line = /\s-/.test(typed) || (/\s/.test(typed) && !absolute)
  return { command: line ? 'line' : acpCommandProblem(typed, windows), env: rows }
}

// Whether it can be run as it stands, and, with a name too, saved.
export function acpAgentTestable(draft: AcpAgentDraft, windows: boolean): boolean {
  return draft.command.trim() !== '' && acpCommandProblem(draft.command.trim(), windows) === null && acpAgentProblems(draft, windows).env.size === 0
}
export const acpAgentSavable = (draft: AcpAgentDraft, windows: boolean): boolean => draft.name.trim() !== '' && acpAgentTestable(draft, windows)

export function moved<T>(rows: readonly T[], from: number, by: -1 | 1): T[] {
  const next = [...rows]
  const [row] = next.splice(from, 1)
  if (row !== undefined) next.splice(from + by, 0, row)
  return next
}
