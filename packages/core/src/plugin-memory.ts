import { isAddedContext, isLocked, PROMPT_CONTEXT_MESSAGE_LIMIT, withoutAddedContext, type ChatReference, type PluginMemoryAnswer } from '@antumi/protocol'
import { memoryBlock } from './added-block'
import { pluginContextBlocker, type PluginSendTarget } from './plugin-conversations'
import { EventBreaker } from './plugin-event-queue'
import { PluginNeverRan } from './plugin-process-slots'
import { isSlashCommand, PROMPT_CONTEXT_MS, type PromptAddition } from './plugin-prompt-context'
import type { PluginRateLimits } from './plugin-rate-limits'
import type { PluginMemoryTarget } from './plugin-service'

export const REMEMBER_MS = 15_000
export const MAX_WAITING_TO_REMEMBER = 20
// Sends retried with the same ref get what the first was given, and are handed over once.
const KNOWN_SENDS = 64

export type PluginMemoryDeps = {
  // Those that can be the store, by plugin id: the first is.
  targets(): PluginMemoryTarget[]
  recall(id: string, conversationId: string, text: string, signal: AbortSignal): Promise<PluginMemoryAnswer>
  remember(id: string, conversationId: string, text: string, signal: AbortSignal): Promise<void>
  // Throws when there is none.
  conversation(id: string): PluginSendTarget
  limits: Pick<PluginRateLimits, 'take'>
  // Keeps the text as pasted text of the conversation's (AttachmentStore.putText), returning its path.
  putText(conversationId: string, text: Uint8Array): Promise<string>
  // The store was paused: the plugin listing carries it.
  changed(): void
  now?: () => number
  log?: (line: string) => void
}

// Whether the store takes part in a conversation: only where the user talks to an agent themselves,
// as plugins' added context does.
export function memoryApplies(conversation: PluginSendTarget): boolean {
  return !isLocked(conversation) && pluginContextBlocker(conversation) === null
}

// The external memory store: one plugin, asked what it remembers before a message of the user's
// goes to an agent, and handed the message afterwards when it takes them (docs/PLUGINS.md, 记忆库).
// Antumi's own agent memory (agent-memory-*.ts) has nothing to do with it. With no such plugin
// the send path pays for one check.
export class PluginMemory {
  private store: PluginMemoryTarget | null = null
  private readonly breakers = new Map<string, EventBreaker>()
  private readonly recalled = new Map<string, Promise<PromptAddition | null>>()
  private readonly handed = new Set<string>()
  // Held here alone: what waits is lost with a restart.
  private waiting: Array<{ conversationId: string; text: string }> = []
  private handing = false
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(private readonly deps: PluginMemoryDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.error(`[antumi-core] ${line}`))
  }

  // For when the plugins change, not on each message. True when another plugin is the store now.
  rebuild(): boolean {
    const before = this.store?.id
    this.store = this.deps.targets()[0] ?? null
    const moved = this.store?.id !== before
    // What was said for one store is not handed to another.
    if (moved || !this.store?.declaration.remember) this.waiting = []
    return moved
  }

  paused(id: string): { error: string; at: number } | null { return this.breakers.get(id)?.paused ?? null }

  // Turned on again, updated, or resumed by the user: asked again from a clean slate.
  reset(id: string): void { this.breakers.get(id)?.reset() }

  // Null at once when nothing is to be asked. Otherwise what to add after the message, never later
  // than PROMPT_CONTEXT_MS. ref and references: as PluginPromptContext.prepare takes them.
  recall(conversationId: string, text: string, ref?: string, references?: readonly ChatReference[]): Promise<PromptAddition | null> | null {
    const store = this.store
    if (!store) return null
    const key = ref === undefined ? null : `${conversationId}\n${ref}`
    const earlier = key === null ? undefined : this.recalled.get(key)
    if (earlier) return earlier
    if (this.paused(store.id) || !text.trim() || isSlashCommand(text) || references?.some(isAddedContext) || !this.applies(conversationId)) return null
    const pending = this.ask(store, conversationId, text.slice(0, PROMPT_CONTEXT_MESSAGE_LIMIT))
    if (key !== null) {
      this.recalled.set(key, pending)
      if (this.recalled.size > KNOWN_SENDS) this.recalled.delete(this.recalled.keys().next().value!)
    }
    return pending
  }

  // A message of the user's own that was sent, to keep: handed over behind the send, one at a time.
  said(conversationId: string, text: string, ref?: string, references?: readonly ChatReference[]): void {
    const store = this.store
    if (!store?.declaration.remember || this.paused(store.id)) return
    const own = references?.some(isAddedContext) ? withoutAddedContext(text, references).text : text
    if (!own.trim() || isSlashCommand(own) || !this.applies(conversationId)) return
    if (ref !== undefined) {
      const key = `${conversationId}\n${ref}`
      if (this.handed.has(key)) return
      this.handed.add(key)
      if (this.handed.size > KNOWN_SENDS) this.handed.delete(this.handed.keys().next().value!)
    }
    this.waiting.push({ conversationId, text: own.slice(0, PROMPT_CONTEXT_MESSAGE_LIMIT) })
    if (this.waiting.length > MAX_WAITING_TO_REMEMBER) {
      this.waiting.shift()
      this.log(`plugin ${store.id}: too many messages wait to be remembered, the oldest was dropped`)
    }
    if (!this.handing) void this.handOver()
  }

  private applies(conversationId: string): boolean {
    try { return memoryApplies(this.deps.conversation(conversationId)) } catch { return false }
  }

  private async handOver(): Promise<void> {
    this.handing = true
    try {
      for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
        const store = this.store
        if (!store || this.paused(store.id)) { this.waiting = []; return }
        const { conversationId, text } = next
        await this.call(store.id, 'memoryRemember', REMEMBER_MS, (signal) => this.deps.remember(store.id, conversationId, text, signal))
      }
    } finally { this.handing = false }
  }

  private async ask({ id, declaration }: PluginMemoryTarget, conversationId: string, text: string): Promise<PromptAddition | null> {
    const answer = await this.call(id, 'memoryRecall', PROMPT_CONTEXT_MS, (signal) => this.deps.recall(id, conversationId, text, signal))
    if (!answer?.text.trim()) return null
    let path: string
    try { path = await this.deps.putText(conversationId, Buffer.from(answer.text)) }
    catch (error) { this.log(`plugin ${id}: what it remembers could not be kept: ${error instanceof Error ? error.message : String(error)}`); return null }
    // Its own paragraph, the reference over all of it, as added context is placed.
    const block = memoryBlock(declaration.label, answer.text)
    return {
      text: `\n\n${block}`,
      references: [{
        start: 2, end: 2 + block.length,
        target: { kind: 'file', path, relative: null, pasted: { lines: answer.text.split('\n').length, origin: { plugin: id, title: answer.title ?? declaration.label, context: true, memory: true } } }
      }]
    }
  }

  // Null when it failed, which counts toward pausing it, or was not asked at all.
  private async call<T>(id: string, bucket: 'memoryRecall' | 'memoryRemember', ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    try { this.deps.limits.take(id, bucket) }
    catch (error) { this.log(`plugin ${id}: ${bucket} skipped: ${error instanceof Error ? error.message : String(error)}`); return null }
    let breaker = this.breakers.get(id)
    if (!breaker) this.breakers.set(id, breaker = new EventBreaker())
    // A call still waiting for its turn may take a moment longer than its signal to say so.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`没有在 ${ms / 1000} 秒内回答`)), ms + 20) })
    try {
      const answer = await Promise.race([run(AbortSignal.timeout(ms)), late])
      breaker.success()
      return answer
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.log(`plugin ${id} failed ${bucket}: ${message}`)
      if (!(error instanceof PluginNeverRan) && breaker.failure(message, this.now())) {
        this.log(`plugin ${id}: memory paused after repeated failures`)
        this.waiting = []
        this.deps.changed()
      }
      return null
    } finally { clearTimeout(timer) }
  }
}
