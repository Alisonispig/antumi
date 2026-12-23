import type { HostKey } from '../../shared/backend-location'
import { createHostStore, type CoreState, type HostStore } from './host-store'
import type { WindowState } from './window-store'

// The hosts (backends) this window shows, each with the store of what it says. There is no "current"
// host to fall back on: whoever reads one names it, by its key or by an id that is on it (hostOf).
const stores = new Map<HostKey, HostStore>()
let keys: readonly HostKey[] = []
const listeners = new Set<() => void>()
// What perHost keeps, to let go of it with a host that leaves.
const kept = new Set<(host: HostKey) => void>()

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

// Whoever holds something of a host in a place of the window's own, told before the host goes: its ids
// can still be looked up then.
const leaving = new Set<(host: HostKey) => void>()
export function onHostLeaving(listener: (host: HostKey) => void): () => void {
  leaving.add(listener)
  return () => { leaving.delete(listener) }
}

// Lets go of what the window holds of a host. Its connection is ended first (startHostConnection).
export function removeHost(host: HostKey): void {
  if (!stores.has(host)) return
  for (const tell of [...leaving]) tell(host)
  stores.delete(host)
  for (const forget of kept) forget(host)
  changed()
}

// Every host's store followed from outside React: what each says, and that the list of them changed.
export function followCores(each: (host: HostKey, next: CoreState, previous: CoreState) => void, listChanged: () => void = () => {}): () => void {
  let offStores: (() => void)[] = []
  const follow = () => {
    offStores.forEach((off) => off())
    offStores = [...stores].map(([host, store]) => store.subscribe((next, previous) => each(host, next, previous)))
  }
  follow()
  const offList = subscribeHosts(() => { follow(); listChanged() })
  return () => { offList(); offStores.forEach((off) => off()) }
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

// One of something for each host, made when first asked for and let go of with the host. `end`: for
// what goes on by itself, as a timer does, or holds something the page would keep.
export function perHost<T>(make: (host: HostKey) => T, end?: (made: T) => void): (host: HostKey) => T {
  const made = new Map<HostKey, T>()
  kept.add((host) => {
    const gone = made.get(host)
    made.delete(host)
    if (gone !== undefined) end?.(gone)
  })
  return (host) => {
    const known = made.get(host)
    if (known !== undefined) return known
    const fresh = make(host)
    if (stores.has(host)) made.set(host, fresh)
    return fresh
  }
}
