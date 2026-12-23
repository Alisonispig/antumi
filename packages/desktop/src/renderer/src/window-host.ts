import { createElement, useSyncExternalStore, type ReactNode } from 'react'
import { hostKey, type BackendLocationState, type HostKey } from '../../shared/backend-location'
import { resolveCoreEndpoint } from './core-endpoint'
import { backendAccess, backendLocation } from './desktop-bridge'
import { HostScope } from './host-scope'
import { hostKeys, registerHost, renameHost, subscribeHosts } from './hosts'
import { renameWindowHost } from './window-store'

// The one host this window shows, as long as main has one backend: once a window learns its hosts
// from main, this is what gives way to that.

// What it is called until main says where the backend runs. That may take a server's whole
// connecting, and the window is drawn meanwhile, on a store that says nothing yet.
const STARTING: HostKey = 'local'

function runningKey({ running, chosen }: BackendLocationState): HostKey | null {
  if (running === 'local') return 'local'
  return chosen.kind === running ? hostKey(chosen) : null
}

// Main answers backendAccess only when the backend is up, but knows where it will be before that:
// asking for core's endpoint waits for just that much. The location is asked for only then, as it
// lists the WSL distros too.
async function runningHost(): Promise<HostKey> {
  const placed = backendAccess().then(({ where }) => hostKey(where ?? { kind: 'local' }))
  if (!window.antumi?.backendLocation) return placed
  const early = await Promise.race([placed, resolveCoreEndpoint().then(() => null, () => null)])
  if (early) return early
  const decided = backendLocation().then((state) => (state && runningKey(state)) ?? placed)
  return Promise.race([placed, decided])
}

// Registers the window's host at once and answers with its key once that is certain; nothing may be
// connected to, or keep the key, before.
export async function startWindowHost(): Promise<HostKey> {
  registerHost(STARTING)
  const host = await runningHost()
  if (host !== STARTING) {
    renameHost(STARTING, host)
    renameWindowHost(STARTING, host)
  }
  return host
}

// The scope of all this window draws.
export function WindowHostScope({ children }: { children: ReactNode }) {
  const [host] = useSyncExternalStore(subscribeHosts, hostKeys)
  if (!host) throw new Error('startWindowHost was not called')
  return createElement(HostScope, { host }, children)
}
