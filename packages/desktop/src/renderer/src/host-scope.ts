import { createContext, createElement, useCallback, useContext, useRef, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'
import type { HostKey } from '../../shared/backend-location'
import type { CoreState } from './host-store'
import { coreOf, hostKeys, registerHost, subscribeHosts } from './hosts'
import { useWindow, type WindowState } from './window-store'

const ScopeContext = createContext<HostKey | null>(null)

// While code outside React still reads the one host without naming it: goes once nothing does.
const SOLE_HOST: HostKey = 'local'
const sole = registerHost(SOLE_HOST)

// Everything under it belongs to one host: what useCore reads there, and where its actions go.
export function HostScope({ host, children }: { host: HostKey; children?: ReactNode }): ReactElement {
  return createElement(ScopeContext.Provider, { value: host }, children)
}

export function useHostKey(): HostKey {
  return useContext(ScopeContext) ?? SOLE_HOST
}

// What the host of the nearest HostScope says.
export const useCore = Object.assign(function useCore<T>(select: (state: CoreState) => T): T {
  const useHostStore = coreOf(useHostKey())
  return useHostStore(select)
}, { getState: sole.getState, setState: sole.setState, subscribe: sole.subscribe, getInitialState: sole.getInitialState })

// What a component derives from what the window shows and what its host says together, as the task of
// the selected id is. The two stores change one after the other, so this reads both when it draws; as
// with useCore, the selector answers a plain value or something kept in a store.
export function useWindowAndCore<T>(select: (w: WindowState, s: CoreState) => T): T {
  const core = coreOf(useHostKey())
  const subscribe = useCallback((listener: () => void) => {
    const offWindow = useWindow.subscribe(listener)
    const offCore = core.subscribe(listener)
    return () => { offWindow(); offCore() }
  }, [core])
  return useSyncExternalStore(subscribe, () => select(useWindow.getState(), core.getState()), () => select(useWindow.getInitialState(), core.getInitialState()))
}

export type OfHost<T> = { host: HostKey; value: T }

function subscribeAll(listener: () => void): () => void {
  let offStores: (() => void)[] = []
  const follow = () => {
    offStores.forEach((off) => off())
    offStores = hostKeys().map((host) => coreOf(host).subscribe(listener))
  }
  follow()
  const offHosts = subscribeHosts(() => { follow(); listener() })
  return () => { offHosts(); offStores.forEach((off) => off()) }
}

type HostsRead<T> = { select: (state: CoreState) => T; states: readonly CoreState[]; list: readonly OfHost<T>[] }

// Each host is read only when its own state changed since, and the same list answers while no value
// differs: a change on one host leaves the others' values, and whoever shows them, as they were.
export function readHosts<T>(select: (state: CoreState) => T, last: HostsRead<T> | null): HostsRead<T> {
  const keys = hostKeys()
  const states = keys.map((host) => coreOf(host).getState())
  const list = keys.map((host, i): OfHost<T> => {
    const state = coreOf(host).getState()
    const before = last?.list[i]
    const kept = before && before.host === host ? before : null
    if (kept && last?.select === select && last.states[i] === state) return kept
    const value = select(state)
    return kept && Object.is(kept.value, value) ? kept : { host, value }
  })
  const same = last !== null && last.list.length === list.length && list.every((each, i) => each === last.list[i])
  return { select, states, list: same ? last.list : list }
}

// What every host says, for the lists that show them together. As with useCore, the selector answers
// a plain value or something kept in the store.
export function useHosts<T>(select: (state: CoreState) => T): readonly OfHost<T>[] {
  const last = useRef<HostsRead<T> | null>(null)
  const read = () => (last.current = readHosts(select, last.current)).list
  return useSyncExternalStore(subscribeAll, read, read)
}
