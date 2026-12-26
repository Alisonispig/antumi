import { homedir } from 'node:os'
import { stripVTControlCharacters } from 'node:util'
import { redactReport } from './chat-start-report'
import { masked } from './plugin-runs'

const DETAIL_LENGTH = 2000
const KEPT = 16 * 1024
// Shorter than this, a piece of a value at the cut is ordinary text.
const MIN_PIECE = 4

// The end of what a process prints, enough to hold the longest value whole, so one can be found
// and taken out before anything is cut.
export class OutputTail {
  private text = ''
  private cut = false
  private readonly limit: number

  constructor(private readonly env: Readonly<Record<string, string>>) {
    this.limit = KEPT + Math.max(0, ...Object.values(env).map((value) => value.length))
  }

  add(chunk: string): void {
    this.text += chunk
    if (this.text.length <= this.limit) return
    this.text = this.text.slice(-this.limit)
    this.cut = true
  }

  // Null when it said nothing.
  detail(): string | null {
    return withoutValues(this.cut ? this.withoutCutValue() : this.text, this.env)
  }

  // The cut may have left the end of a value at the start, which no longer reads as the value.
  private withoutCutValue(): string {
    let drop = 0
    for (const value of Object.values(this.env)) {
      for (let at = 1; at <= value.length - MIN_PIECE; at++) {
        if (value.length - at <= drop) break
        if (this.text.startsWith(value.slice(at))) { drop = value.length - at; break }
      }
    }
    return this.text.slice(drop)
  }
}

// Text of a user's agent, fit to show: no variable's value, no colour codes, cut to its end. A value
// too short to be a secret ("1") is taken out only beside its name, or every 1 would go.
export function withoutValues(text: string, env: Readonly<Record<string, string>>): string | null {
  let out = masked(stripVTControlCharacters(text), Object.values(env))
  for (const [name, value] of Object.entries(env)) {
    if (value) out = out.replace(new RegExp(`(\\b${name}["']?\\s*[:=]\\s*["']?)${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'g'), '$1•••')
  }
  out = redactReport(out, homedir()).trim()
  return out.length > DETAIL_LENGTH ? `…${out.slice(-DETAIL_LENGTH)}` : out || null
}

const MASK = '•••'
// A line this long without an end is let go rather than kept or shown in part.
const LONGEST_LINE = 64 * 1024

// What of a user's agent's launch may not show. secrets: its variables' values, kept out of every log
// and report. launch: its command, arguments and variables' names as well, for what a phone may see.
export type LaunchMask = { secrets: (text: string) => string; launch: (text: string) => string }

// Of a launch core no longer knows, nothing can be told apart, so nothing shows.
export const HIDE_ALL: LaunchMask = { secrets: () => MASK, launch: () => MASK }

export function launchMask({ command, args, env }: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }): LaunchMask {
  const values = Object.values(env)
  const short = Object.entries(env).filter(([, value]) => value)
    .map(([name, value]) => new RegExp(`(${escaped(name)}["'\\\\]*\\s*[:=]\\s*["'\\\\]*)${escaped(value)}(?!\\w)`, 'g'))
  const secrets = (text: string) => short.reduce((rest, each) => rest.replace(each, `$1${MASK}`), masked(text, values))
  const parts = [command, command.split(/[\\/]/).at(-1) ?? '', ...args, ...args.flatMap((arg) => /^--?[^=\s]+=(.+)$/s.exec(arg)?.[1] ?? []), ...Object.keys(env)]
  const words = [...new Set(parts.flatMap((part) => [part, JSON.stringify(part).slice(1, -1)]))].filter((part) => part.length > 1).sort((a, b) => b.length - a.length)
  // A short one ("-y", "acp") only as a word of its own, or half of any text would go.
  const named = words.length ? new RegExp(words.map((word) => (word.length < 4 ? `(?<![\\w-])${escaped(word)}(?![\\w-])` : escaped(word))).join('|'), 'g') : null
  return { secrets, launch: (text) => (named ? secrets(text).replace(named, MASK) : secrets(text)) }
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Every string in a value a protocol frame carries.
export function maskedValue(value: unknown, mask: (text: string) => string): unknown {
  if (typeof value === 'string') return mask(value)
  if (Array.isArray(value)) return value.map((each) => maskedValue(each, mask))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, maskedValue(each, mask)]))
}

// Hands an error output on by whole lines, so a value that came in two chunks is still found.
export class WholeLines {
  private rest = ''
  private dropping = false

  add(chunk: string): string {
    const text = this.rest + chunk
    const end = text.lastIndexOf('\n') + 1
    this.rest = text.slice(end)
    const whole = this.dropping ? text.slice(text.indexOf('\n') + 1 || text.length, end) : text.slice(0, end)
    if (end) this.dropping = false
    if (this.rest.length > LONGEST_LINE) {
      this.rest = ''
      this.dropping = true
    }
    return whole
  }

  end(): string {
    const last = this.dropping ? '' : this.rest
    this.rest = ''
    return last
  }
}
