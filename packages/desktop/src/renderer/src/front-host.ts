import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { HostKey } from '../../shared/backend-location'
import { subscribeCores } from './host-scope'
import { coreOf, hostInFront, hostKeys, hostOf } from './hosts'
import { useWindow, type WindowState } from './window-store'

// Which host a part of the window speaks of when nothing in it says: never a "current" host that an
// action may fall back on, only where new things start and whose readings the bars show.

// Drawn on before main told of any host, or with none connected: a host with nothing in it.
const NO_HOST: HostKey = 'local'

const connectedFirst = (): HostKey =>
  hostKeys().find((host) => coreOf(host).getState().connection === 'connected') ?? hostKeys()[0] ?? NO_HOST

const here = (host: HostKey | null): HostKey | null => host !== null && hostKeys().includes(host) ? host : null

// Where something new starts when it was asked for from no project or context: beside what is in front.
export function hostForNew(): HostKey {
  return here(hostInFront(useWindow.getState())) ?? connectedFirst()
}

// Whose readings the bars show: what is in front, else what last was.
export function frontHost(): HostKey {
  const w = useWindow.getState()
  return here(hostInFront(w)) ?? here(w.lastHost) ?? connectedFirst()
}

// The host the pages of settings, agents, routines and worktrees show.
export function configurationHost(): HostKey {
  return here(useWindow.getState().configurationHost) ?? frontHost()
}

const configuring = (w: WindowState): boolean => w.settingsOpen || w.routinesOpen || w.worktreesOpen || (w.section === 'squads' && !w.overviewOpen && !w.inboxOpen)

// One of the configuration pages opens on the host in front, and stays on it while such a page is
// open, whatever is selected behind it; a team opened by itself is of its own host.
useWindow.subscribe((next, previous) => {
  const front = here(hostInFront(next))
  if (front && front !== next.lastHost) useWindow.setState({ lastHost: front })
  const squad = next.selectedSquadId !== previous.selectedSquadId ? here(hostOf(next.selectedSquadId)) : null
  if (squad || (configuring(next) && !configuring(previous))) rememberConfigurationHost(squad ?? here(hostInFront(previous)))
})

// Said after the page opens, for one that is about a host by name.
export function rememberConfigurationHost(host: HostKey | null): void {
  const wanted = host ?? configurationHost()
  if (useWindow.getState().configurationHost !== wanted) useWindow.setState({ configurationHost: wanted })
}

function subscribe(listener: () => void): () => void {
  const offWindow = useWindow.subscribe(listener)
  const offCores = subscribeCores(listener)
  return () => { offWindow(); offCores() }
}

export const useHostForNew = (): HostKey => useSyncExternalStore(subscribe, hostForNew, hostForNew)
export const useFrontHost = (): HostKey => useSyncExternalStore(subscribe, frontHost, frontHost)
export const useConfigurationHost = (): HostKey => useSyncExternalStore(subscribe, configurationHost, configurationHost)

// The host of what has this id. One gone from its host's lists, as a conversation just deleted is,
// stays with that host until its pane closes; one no host lists is taken to be of the host in front,
// which with one host is the one.
export function useHostOf(id: string | null): HostKey {
  const find = useCallback(() => hostOf(id), [id])
  const found = useSyncExternalStore(subscribeCores, find, find)
  const known = useRef<{ id: string | null; host: HostKey } | null>(null)
  if (found) known.current = { id, host: found }
  const front = useFrontHost()
  return found ?? (known.current?.id === id ? here(known.current.host) : null) ?? front
}

// The host of a project another window names by its path alone: the one new things start on when it
// has it, else the first that does.
export function hostWithProject(path: string): HostKey {
  const wanted = hostForNew()
  const has = (host: HostKey) => {
    const { conversations, tasks } = coreOf(host).getState()
    return Object.values(conversations).some((each) => each.projectPaths.includes(path)) || Object.values(tasks).some((task) => task.repos.some((repo) => repo.path === path))
  }
  return has(wanted) ? wanted : hostKeys().find(has) ?? wanted
}
