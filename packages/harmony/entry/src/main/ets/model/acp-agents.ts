import { flagOf, numberOf, numberOrNull, recordOrNull, textOf, textOrNull, textsOf } from '../link/json'
import type { JsonValue } from '../link/json'

// The agents the user added on the computer (acpAgents.*), as the Android app's acp-agents.ts: all of
// one agent kind, told apart by instance, each named, drawn and limited by what core sends, so one
// added later needs no new app.

// The kinds whose agents the user adds (protocol's descriptors marked userDefined). This is the one
// place that names them.
export const ACP_KIND: string = 'acp'
const USER_DEFINED: string[] = [ACP_KIND]

export function isUserDefined(agent: string): boolean {
  return USER_DEFINED.indexOf(agent) >= 0
}

export interface AcpAgent {
  id: string
  name: string
  // A PNG data URL as core sent it; '' for the kind's own mark.
  icon: string
  // The permission modes it may start in.
  modes: string[]
  // Its messages carry only what the user wrote.
  messageOnly: boolean
  // Its command is nowhere on the computer's search path.
  missing: boolean
  // Removed on the computer: kept while a conversation still names it, and starts no more.
  removed: boolean
  updatedAt: number
}

// The one a conversation runs, under the name it had when core last said.
export interface AcpAgentRef {
  id: string
  name: string
}

export function parseAcpAgent(value: JsonValue | undefined): AcpAgent | null {
  const record = recordOrNull(value)
  if (record === null) return null
  const id = textOrNull(record['id'])
  const name = textOrNull(record['name'])
  if (id === null || name === null) return null
  return {
    id: id,
    name: name,
    icon: textOf(record['icon'], ''),
    modes: textsOf(record['modes']),
    messageOnly: flagOf(record['messageOnly']),
    missing: textOf(record['status'], 'ready') === 'missing',
    removed: numberOrNull(record['removedAt']) !== null,
    updatedAt: numberOf(record['updatedAt'], 0)
  }
}

export function parseAcpAgents(value: JsonValue | undefined): AcpAgent[] {
  const out: AcpAgent[] = []
  if (!Array.isArray(value)) return out
  for (const raw of value) {
    const agent = parseAcpAgent(raw)
    if (agent !== null) out.push(agent)
  }
  return out
}

export function parseAcpAgentRef(value: JsonValue | undefined): AcpAgentRef | null {
  const record = recordOrNull(value)
  if (record === null) return null
  const id = textOrNull(record['id'])
  const name = textOrNull(record['name'])
  return id === null || name === null ? null : { id: id, name: name }
}

export function acpAgentOf(instances: AcpAgent[] | null, id: string): AcpAgent | null {
  return (instances ?? []).find((each: AcpAgent) => each.id === id) ?? null
}

export function upsertAcpAgent(instances: AcpAgent[], agent: AcpAgent): AcpAgent[] {
  if (!instances.some((each: AcpAgent) => each.id === agent.id)) return instances.concat([agent])
  return instances.map((each: AcpAgent) => each.id === agent.id ? agent : each)
}

// The icon is the user's own content: drawn only as a PNG bitmap, never read as SVG or markup.
export function pngIcon(icon: string): string {
  return icon.startsWith('data:image/png;base64,') ? icon : ''
}

export function acpIcon(ref: AcpAgentRef | null, instances: AcpAgent[] | null): string {
  if (ref === null) return ''
  const instance = acpAgentOf(instances, ref.id)
  return instance === null ? '' : pngIcon(instance.icon)
}

// Changes when what a conversation shows of its agent does, for a list that keeps its rows by key.
export function acpStamp(ref: AcpAgentRef | null, instances: AcpAgent[] | null): number {
  if (ref === null) return 0
  return acpAgentOf(instances, ref.id)?.updatedAt ?? 0
}

// Removed on the computer: its conversation is read, and goes on only with another agent.
export function acpRemoved(ref: AcpAgentRef | null, instances: AcpAgent[] | null): boolean {
  if (ref === null) return false
  const instance = acpAgentOf(instances, ref.id)
  return instance !== null && instance.removed
}

// Its messages carry only what the user wrote. Until the instance is known, taken to be so: adding
// nothing is right either way.
export function acpMessageOnly(ref: AcpAgentRef | null, instances: AcpAgent[] | null): boolean {
  if (ref === null) return false
  const instance = acpAgentOf(instances, ref.id)
  return instance === null || instance.messageOnly
}
