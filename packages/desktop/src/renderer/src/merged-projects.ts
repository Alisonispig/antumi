import { useMemo } from 'react'
import type { HostKey } from '../../shared/backend-location'
import { useEachHost, type OfHost } from './host-scope'
import { useProjectKeys, type ProjectKeys } from './project-keys'

// A repository checked out on several computers is one project in the lists: where each of them has it,
// this computer first, then as the hosts come. The first is its lead, whose fold, place, colour and
// mark it goes by.
export type ProjectPlace = { host: HostKey; project: string }
export type MergedProjects = {
  // Every place of the project at `project` on `host`; only its own where it is not merged.
  places: (host: HostKey, project: string) => readonly ProjectPlace[]
  // The same for each of its places.
  id: (host: HostKey, project: string) => string
}

const ownId = (host: HostKey, project: string) => `${host}\n${project}`

export function mergeProjects(each: readonly OfHost<ProjectKeys>[]): MergedProjects {
  const byKey = new Map<string, ProjectPlace[]>()
  const ordered = [...each.filter(({ host }) => host === 'local'), ...each.filter(({ host }) => host !== 'local')]
  for (const { host, value } of ordered) {
    for (const [project, key] of Object.entries(value)) {
      if (key === null) continue
      const places = byKey.get(key)
      if (places) places.push({ host, project })
      else byKey.set(key, [{ host, project }])
    }
  }
  const merged = new Map<string, readonly ProjectPlace[]>()
  for (const places of byKey.values()) {
    // Two of it on one computer are kept apart there, so there is no telling which of them another's is.
    if (places.length < 2 || new Set(places.map(({ host }) => host)).size !== places.length) continue
    for (const { host, project } of places) merged.set(ownId(host, project), places)
  }
  return {
    places: (host, project) => merged.get(ownId(host, project)) ?? [{ host, project }],
    id: (host, project) => {
      const lead = merged.get(ownId(host, project))?.[0]
      return lead ? ownId(lead.host, lead.project) : ownId(host, project)
    }
  }
}

export const APART: MergedProjects = mergeProjects([])

const allKeys = (keys: ProjectKeys) => keys

export function useMergedProjects(): MergedProjects {
  const each = useEachHost(useProjectKeys.of, allKeys)
  return useMemo(() => each.length < 2 ? APART : mergeProjects(each), [each])
}
