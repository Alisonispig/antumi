import { createElement, useSyncExternalStore, type ReactNode } from 'react'
import type { ConnectedHost, HostKey } from '../../shared/backend-location'
import { watchHosts } from './desktop-bridge'
import { HostScope } from './host-scope'
import { hostKeys, registerHost, removeHost, subscribeHosts } from './hosts'
import { renameWindowHost } from './window-store'

// The hosts this window shows, as main tells of them, each started here once it is up. One that is
// still starting has a store already, which says it is connecting: the window is drawn on that.

// What runs for a host; it answers with what ends its connection.
type Start = (host: HostKey) => () => void

// Follows main's hosts for as long as the window is there. Answers with the first to be up.
export function startWindowHosts(start: Start): Promise<HostKey> {
  const running = new Map<HostKey, () => void>()
  let answer: (host: HostKey) => void = () => {}
  const first = new Promise<HostKey>((resolve) => { answer = resolve })
  watchHosts((hosts: readonly ConnectedHost[]) => {
    for (const { key } of hosts) registerHost(key)
    const up = hosts.filter(({ state }) => state === 'up').map(({ key }) => key)
    for (const gone of hostKeys().filter((key) => !hosts.some((host) => host.key === key))) {
      const stop = running.get(gone)
      stop?.()
      running.delete(gone)
      // The app gave up on it for another before it was ever up: pages opened meanwhile go there too.
      if (!stop && up[0]) renameWindowHost(gone, up[0])
      removeHost(gone)
    }
    for (const host of up) {
      if (running.has(host)) continue
      running.set(host, start(host))
      answer(host)
    }
  })
  return first
}

// The scope of all this window draws; nothing until main has said, which it does without waiting for
// a backend.
export function WindowHostScope({ children }: { children: ReactNode }) {
  const [host] = useSyncExternalStore(subscribeHosts, hostKeys, hostKeys)
  return host ? createElement(HostScope, { host }, children) : null
}
