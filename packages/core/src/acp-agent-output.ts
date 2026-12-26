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
