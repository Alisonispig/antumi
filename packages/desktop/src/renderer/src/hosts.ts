import type { HostKey } from '../../shared/backend-location'
import { createHostStore, type HostStore } from './host-store'
import type { WindowState } from './window-store'

// The hosts (backends) this window shows, each with the store of what it says. There is no "current"
// host to fall back on: whoever reads one names it, by its key or by an id that is on it (hostOf).
const stores = new Map<HostKey, HostStore>()
let keys: readonly HostKey[] = []
const listeners = new Set<() => void>()
// What perHost keeps, to follow a host that leaves or is renamed.
const kept = new Set<{ forget(host: HostKey): void; rename(from: HostKey, to: HostKey): void }>()

// No host at all: as one that never connects, with nothing in it, and keeping nothing told to it. What
// was on its way for a host that is gone, or is asked of an id no host has, ends here.
const NOWHERE: HostStore = Object.assign(createHostStore(), { setState: () => {} })

function changed(): void {
  keys = [...stores.keys()]
  for (const listener of [...listeners]) listener()
}

export function registerHost(host: HostKey): HostStore {
  const known = stores.get(host)
  if (known) return known
  const store = createHostStore()
  stores.set(host, store)
  changed()
  return store
}

// Lets go of what the window holds of a host. Its connection is ended first (startHostConnection).
export function removeHost(host: HostKey): void {
  if (!stores.delete(host)) return
  for (const each of kept) each.forget(host)
  changed()
}

// The same host under the name it turned out to have, with all that is kept of it. Only before it is
// connected to: what runs then holds on to the name it was given.
export function renameHost(from: HostKey, to: HostKey): void {
  const store = stores.get(from)
  if (!store || from === to) return
  stores.delete(from)
  stores.set(to, store)
  for (const each of kept) each.rename(from, to)
  changed()
}

export const hostKeys = (): readonly HostKey[] => keys

export function subscribeHosts(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function coreOf(host: HostKey | null): HostStore {
  return (host === null ? undefined : stores.get(host)) ?? NOWHERE
}

// The host a conversation, task, squad, discussion or terminal is on; null for an id none lists. Their
// ids differ between hosts, so the first to have it is the one. Looked up in what the stores hold
// rather than in a table beside them: nothing to keep in step, and no cost as they change.
export function hostOf(id: string | null | undefined): HostKey | null {
  if (!id) return null
  for (const [host, store] of stores) {
    const s = store.getState()
    if (s.conversations[id] || s.tasks[id] || s.discussions[id] || s.squads[id] || s.terminals.some((terminal) => terminal.id === id)) return host
  }
  return null
}

// The host of what the window has in front, by what is selected there; null on a page with nothing
// selected, which says nothing of a host.
export function hostInFront(w: WindowState): HostKey | null {
  if (w.section === 'plugin') return w.pluginPage?.host ?? null
  if (w.section === 'conversations') return w.conversationDraft ? w.conversationDraftHost : hostOf(w.selectedConversationId)
  return hostOf(w.section === 'discussions' ? w.selectedDiscussionId : w.section === 'squads' ? w.selectedSquadId : w.selectedId)
}

// One of something for each host, made when first asked for and let go of with the host.
export function perHost<T>(make: (host: HostKey) => T): (host: HostKey) => T {
  const made = new Map<HostKey, T>()
  kept.add({
    forget: (host) => { made.delete(host) },
    rename: (from, to) => {
      const one = made.get(from)
      if (one === undefined) return
      made.delete(from)
      made.set(to, one)
    }
  })
  return (host) => {
    const known = made.get(host)
    if (known !== undefined) return known
    const fresh = make(host)
    if (stores.has(host)) made.set(host, fresh)
    return fresh
  }
}
