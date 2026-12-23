import { useEffect } from 'react'
import { create } from 'zustand'
import { useCore, useHostKey } from './core-store'
import { projectColorKey } from './project-colors'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Each project's own icon as core found it, by projectColorKey: a data URL, or null for none.
const useProjectIcons = create<{ icons: Record<string, string | null> }>()(() => ({ icons: {} }))
const asked = new Set<string>()

function askFor(host: HostKey, path: string): void {
  const rpc = coreOf(host).getState().rpc
  const key = projectColorKey(path)
  if (!rpc?.features.includes('project-icons') || asked.has(key)) return
  asked.add(key)
  void rpc.call('projects.icon', { path }).then(
    (icon) => useProjectIcons.setState((state) => ({ icons: { ...state.icons, [key]: icon } })),
    () => asked.delete(key)
  )
}

// The project's icon, unless another project shows the very same one: a template's stock icon
// copied into several projects tells them apart less than their letters do.
export function useProjectIcon(path: string, wanted = true): string | null {
  const host = useHostKey()
  const key = projectColorKey(path)
  const connected = useCore((state) => state.rpc !== null)
  useEffect(() => { if (connected && wanted) askFor(host, path) }, [connected, wanted, path, host])
  return useProjectIcons(({ icons }) => {
    const icon = icons[key]
    if (!icon || !wanted) return null
    return Object.entries(icons).some(([other, value]) => other !== key && value === icon) ? null : icon
  })
}
