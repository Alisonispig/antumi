import { createElement, useSyncExternalStore, type ReactNode } from 'react'
import type { ConnectedHost, HostKey } from '../../shared/backend-location'
import { watchHosts } from './desktop-bridge'
import { HostScope } from './host-scope'
import { hostKeys, registerHost, removeHost } from './hosts'

// The hosts this window shows: those that are switched on, as main tells of them. Each has a store from
// then on, which says it is connecting, and is connected to here once its backend is up.

// What runs for a host; it answers with what ends its connection.
type Start = (host: HostKey) => () => void

// One out of reach is still asked, which is how it is found again. This machine's core is found by its
// file whether or not this app started it, so there is nothing to wait for.
const isReached = ({ key, on, state }: ConnectedHost) => on && (state === 'up' || state === 'interrupted' || key === 'local')

const running = new Map<HostKey, () => void>()
let shown: HostKey | null = null
const listeners = new Set<() => void>()

// Pages that are about no host in particular are drawn on one all the same: the first to be reached,
// kept for as long as it is on, so nothing moves as others come and go.
function showOne(on: readonly ConnectedHost[]): void {
  const next = shown !== null && running.has(shown) ? shown : [...running.keys()][0] ?? on[0]?.key ?? null
  if (next === shown) return
  shown = next
  for (const listener of [...listeners]) listener()
}

// Follows main's hosts for as long as the window is there. Answers with the first to be reached.
export function startWindowHosts(start: Start): Promise<HostKey> {
  let answer: (host: HostKey) => void = () => {}
  const first = new Promise<HostKey>((resolve) => { answer = resolve })
  watchHosts((hosts) => {
    const on = hosts.filter((host) => host.on)
    for (const { key } of on) registerHost(key)
    const gone = hostKeys().filter((key) => !on.some((host) => host.key === key))
    for (const host of gone) {
      running.get(host)?.()
      running.delete(host)
    }
    for (const { key } of on.filter(isReached)) {
      if (running.has(key)) continue
      running.set(key, start(key))
      answer(key)
    }
    // Before a host's store goes, nothing is drawn on it any more.
    showOne(on)
    gone.forEach(removeHost)
  })
  return first
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// The scope of what this window draws outside any one host's; nothing until main has said which there
// are, which it does without waiting for a backend.
export function WindowHostScope({ children }: { children: ReactNode }) {
  const host = useSyncExternalStore(subscribe, () => shown, () => shown)
  return host ? createElement(HostScope, { host }, children) : null
}
