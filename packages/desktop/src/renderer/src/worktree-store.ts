import { create } from 'zustand'
import type { ManagedWorktree, WorktreeCleanResult } from '@antumi/protocol'
import { perform } from './core-store'
import { useWindow } from './window-store'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// null until core answers, and for an older core without worktrees. external: the projects' worktrees
// Antumi did not lay out, read only while the page that shows them is open.
export const useWorktrees = create<{ list: ManagedWorktree[] | null; external: ManagedWorktree[] }>()(() => ({ list: null, external: [] }))

// Tasks change in bursts (a run, its exit, a move), and each may change what can be cleaned.
const SETTLE_MS = 1500
// Nothing says when an agent fills a worktree, so the list is read again now and then.
const REFRESH_MS = 5 * 60 * 1000

let pending: ReturnType<typeof setTimeout> | null = null
// Cleans under way, each of which reads the list once at its end rather than after every worktree.
let cleaning = 0

async function load(host: HostKey | null): Promise<void> {
  if (cleaning > 0) return
  const { rpc } = coreOf(host).getState()
  if (!rpc?.features.includes('worktrees')) {
    useWorktrees.setState({ list: null, external: [] })
    return
  }
  const external = useWindow.getState().worktreesOpen && rpc.features.includes('external-worktrees')
  const list = await rpc.call('worktrees.list', external ? { external } : {}).catch(() => null)
  if (!list || coreOf(host).getState().rpc !== rpc) return
  useWorktrees.setState({ list: list.filter((each) => !each.place), ...(external ? { external: list.filter((each) => each.place) } : {}) })
}

export function refreshWorktrees(host: HostKey | null, delay = SETTLE_MS): void {
  if (pending) clearTimeout(pending)
  pending = setTimeout(() => {
    pending = null
    void load(host)
  }, delay)
}

// Reads the list on each connection and when core says it changed, when tasks change, when the
// window comes back, and every few minutes.
export function startWorktreeUpdates(host: HostKey): void {
  coreOf(host).subscribe((state, previous) => {
    if (state.rpc && state.rpc !== previous.rpc) {
      state.rpc.on('worktrees.changed', () => refreshWorktrees(host, 0))
      refreshWorktrees(host, 0)
    } else if (state.tasks !== previous.tasks) {
      refreshWorktrees(host)
    }
  })
  window.addEventListener('focus', () => refreshWorktrees(host, 0))
  setInterval(() => refreshWorktrees(host, 0), REFRESH_MS)
}

// Holds the list as it is while `run` cleans one worktree after another, then reads it.
export async function whileCleaning<T>(host: HostKey, run: () => Promise<T>): Promise<T> {
  cleaning += 1
  try {
    return await run()
  } finally {
    cleaning -= 1
    await load(host)
  }
}

export async function cleanWorktrees(host: HostKey | null, paths: readonly string[], deleteBranch = false): Promise<WorktreeCleanResult[] | null> {
  const results = await perform(host, (rpc) => rpc.call('worktrees.clean', { paths: [...paths], ...(deleteBranch && rpc.features.includes('worktree-branch-clean') ? { deleteBranch } : {}) }))
  await load(host)
  return results
}
