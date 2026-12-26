import { AgentKind, agentDescriptor } from '@antumi/protocol'
import { Rejection } from './rejection'
import type { Connection } from './rpc-server'

// Keeps the user's own agents from a client that says what it reads and does not name them: a kind it
// has never heard of would make it drop the whole answer, not just the one row. A list loses the row;
// anything about one such conversation alone is refused. Core's own connections, which say nothing of
// what they read, are of its version and see all.
const HIDDEN = AgentKind.options.filter((kind) => agentDescriptor(kind).userDefined)
const HIDDEN_KINDS: ReadonlySet<unknown> = new Set(HIDDEN)
const GONE = Symbol('gone')

export class UnreadAgentFilter {
  // conversations: the ones that run such an agent now, which an answer may name by its id alone.
  constructor(private readonly conversations: () => ReadonlySet<string>) {}

  private applies(connection: Connection): boolean {
    return connection.reads !== undefined && HIDDEN.some((kind) => !connection.reads?.has(agentDescriptor(kind).clientRead ?? ''))
  }

  checkRequest(connection: Connection, params: unknown): void {
    if (this.applies(connection) && this.conversations().size && this.names(params)) throw unsupported()
  }

  // An answer as this client may have it. Its frame is searched first, so one with nothing to hide costs no more.
  response(connection: Connection, frame: string, result: unknown): unknown {
    if (!this.concerns(connection, frame)) return result
    const kept = this.without(result)
    if (kept === GONE) throw unsupported()
    return kept
  }

  // A notification likewise; null where it is not to be sent.
  notification(connection: Connection, frame: string, params: unknown): { params: unknown } | null {
    if (!this.concerns(connection, frame)) return { params }
    const kept = this.without(params)
    return kept === GONE ? null : { params: kept }
  }

  private concerns(connection: Connection, frame: string): boolean {
    if (!this.applies(connection)) return false
    if (HIDDEN.some((kind) => frame.includes(`"${kind}"`))) return true
    for (const id of this.conversations()) if (frame.includes(id)) return true
    return false
  }

  private names(value: unknown): boolean {
    if (typeof value === 'string') return this.conversations().has(value)
    if (Array.isArray(value)) return value.some((each) => this.names(each))
    return typeof value === 'object' && value !== null && Object.values(value).some((each) => this.names(each))
  }

  // What is about one goes whole: the row of the nearest list, or all of it.
  private without(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((each) => (typeof each === 'string' && this.conversations().has(each) ? GONE : this.without(each))).filter((each) => each !== GONE)
    if (typeof value !== 'object' || value === null) return value
    const kept: Record<string, unknown> = {}
    for (const [key, each] of Object.entries(value)) {
      if ((key === 'agent' && HIDDEN_KINDS.has(each)) || ((key === 'id' || key === 'conversationId') && typeof each === 'string' && this.conversations().has(each))) return GONE
      if (HIDDEN_KINDS.has(key) || this.conversations().has(key)) continue
      const inner = key === 'agents' && Array.isArray(each) ? each.filter((kind) => !HIDDEN_KINDS.has(kind)) : each
      const rest = this.without(inner)
      if (rest === GONE) return GONE
      kept[key] = rest
    }
    return kept
  }
}

function unsupported(): Rejection {
  return new Rejection('agent-client-unsupported', '这个版本的客户端不支持自定义 ACP 智能体，请升级后再试')
}
