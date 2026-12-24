import { z } from 'zod'
import type { PluginInfo } from '@antumi/protocol'
import type { PluginMemoryTarget } from './plugin-calls'
import type { PluginRegistry } from './plugin-registry'
import { Rejection } from './rejection'

const Named = z.object({ manifest: z.object({ id: z.string() }) })

export type PluginMemoryChoiceDeps = {
  registry: Pick<PluginRegistry, 'find' | 'onRecord' | 'problem' | 'unread' | 'unreadable' | 'closing' | 'memoryStore' | 'keepMemoryStore'>
  // Those that could be the store now, one that lacks a required setting left out.
  able(): PluginMemoryTarget[]
  // Whether its SDK said it answers no recall.
  mute(id: string): boolean
  missingSettings(id: string): boolean
}

// Which plugin is the memory store. The user's to say, and kept: another plugin installed, turned on
// or set up never takes the place of the one in use, not even while that one lacks a setting or is
// paused. Decided without them only where there is nothing to decide, one plugin able to be it and
// none chosen, or the chosen one turned off or gone.
export class PluginMemoryChoice {
  constructor(private readonly deps: PluginMemoryChoiceDeps) {}

  // For whenever the plugins or their settings changed, before anyone reads who the store is.
  settle(): void {
    const { registry } = this.deps
    if (registry.unreadable || registry.closing) return
    const chosen = registry.memoryStore
    if (chosen !== undefined && this.stands(chosen)) return
    const able = this.deps.able()
    const next = able.length === 1 ? able[0]?.id : undefined
    if (next !== chosen) void registry.keepMemoryStore(next).catch((error: unknown) => console.error(`[plugins] could not record the memory store: ${error instanceof Error ? error.message : String(error)}`))
  }

  // The store to ask, null while there is none or the chosen one cannot answer yet.
  get store(): PluginMemoryTarget | null {
    const chosen = this.deps.registry.memoryStore
    return this.deps.able().find(({ id }) => id === chosen) ?? null
  }

  // How each that could be the store stands beside the one that is, as the listing says it.
  standings(): Map<string, Pick<PluginInfo, 'memoryHeldBy' | 'memoryUnchosen'>> {
    const chosen = this.deps.registry.memoryStore
    return new Map(this.deps.able().filter(({ id }) => id !== chosen).map(({ id }) => [id, chosen === undefined ? { memoryUnchosen: true } : { memoryHeldBy: chosen }]))
  }

  async choose(id: string): Promise<void> {
    const { registry } = this.deps
    const refusal = this.refusal(id)
    if (refusal) throw new Rejection('plugin-failed', refusal)
    const before = registry.memoryStore
    if (before === id) return
    try { await registry.keepMemoryStore(id) } catch (error) {
      if (registry.memoryStore === id) void registry.keepMemoryStore(before).catch(() => {})
      throw error
    }
  }

  private refusal(id: string): string | null {
    const { registry } = this.deps
    try {
      if (!registry.onRecord(id).manifest.contributes.memory) return '这个插件不能用作记忆库'
    } catch (error) { return error instanceof Error ? error.message : String(error) }
    const problem = registry.problem(id)
    if (problem) return `这个插件没有启动：${problem}`
    if (this.deps.missingSettings(id)) return '请先填好这个插件的必填设置，再用它作记忆库'
    if (this.deps.mute(id)) return '这个插件的版本不能回答记忆库的询问，请先更新它'
    return this.deps.able().some((each) => each.id === id) ? null : '这个插件现在不能用作记忆库'
  }

  // Its own switch counts, not the one over all plugins, which gives everything back as it was.
  private stands(id: string): boolean {
    const { registry } = this.deps
    const record = registry.find(id)
    // One whose record only a newer Antumi can read is still installed.
    if (!record) return registry.unread.some((each) => Named.safeParse(each).data?.manifest.id === id)
    return record.enabled && record.manifest.contributes.memory !== undefined && !this.deps.mute(id)
  }
}
