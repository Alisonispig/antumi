import { spawn } from 'node:child_process'
import os from 'node:os'
import readline from 'node:readline'
import type { McpProbe, McpProbeCause, McpProbeFailure, McpProbeStage } from '@antumi/protocol'
import { planLaunch } from '@antumi/protocol/node'
import { McpHttpSession, type McpHttpFailure } from './mcp-http'
import type { ResolvedMcpServer } from './mcp-servers'
import { pluginEnvironment } from './plugin-process'

const PROTOCOL_VERSION = '2025-06-18'
// npx and uvx fetch a package on first use, which can take most of a minute.
const TIMEOUT_MS = 60_000
const STDERR_LIMIT = 2000
const MAX_PAGES = 20

type Message = Record<string, unknown>
type Exchange = (message: Message) => Promise<Message | null>

class ProbeError extends Error {
  constructor(message: string, readonly failure: McpProbeFailure) {
    super(message)
  }
}

// Carries a structured transport failure from the probe's HTTP adapter to the stage wrapper;
// the shared session itself keeps throwing its original errors for the agent bridge.
class TransportError extends Error {
  constructor(message: string, readonly failure: McpHttpFailure) {
    super(message)
  }
}

const STAGE_NAMES: Record<McpProbeStage, string> = { initialize: '初始化', listTools: '列出工具' }

// The legacy error text stays in error for older clients; the structured failure carries the same
// facts for clients that say the generated parts in their own language.
export function legacyCause(cause: McpProbeCause): string {
  switch (cause.kind) {
    case 'unreachable': return `连不上 ${cause.url}：${cause.message}${cause.cause === null ? '' : `（${cause.cause}）`}`
    case 'http': return `HTTP ${cause.status}${cause.detail === null ? '' : `：${cause.detail}`}`
    case 'rpc': return cause.message
    case 'closed': return ''
    case 'launch': return `启动不了 ${cause.command}：${cause.detail}`
    case 'exited': return `进程退出了（${cause.code ?? '信号'}）`
    case 'timeout': return `${cause.seconds} 秒内没有回应`
    case 'noPluginTools': return '插件现在没有提供工具，请查看插件是否正常或需要更新'
  }
}

function failedCause(stage: McpProbeStage, cause: McpProbeCause): ProbeError {
  const step = STAGE_NAMES[stage]
  if (cause.kind === 'closed') return new ProbeError(`${step}时连接断了`, { stage, cause })
  return new ProbeError(`${step}失败：${legacyCause(cause)}`, { stage, cause })
}

function knownFailure(error: unknown): ProbeError | null {
  if (error instanceof ProbeError) return error
  if (error instanceof TransportError) return new ProbeError(error.message, { stage: null, cause: error.failure })
  return null
}

// Connects to a server as an agent would, lists its tools and leaves: what the user sees before
// handing it to agents. Never throws: what went wrong is the result.
export async function probeMcpServer(server: ResolvedMcpServer, now: () => number = Date.now, timeoutMs = TIMEOUT_MS): Promise<McpProbe> {
  let connection: Connection
  try {
    connection = server.transport.type === 'stdio' ? openCommand(server.transport, server.pluginId !== undefined) : openHttp(server.transport)
  } catch (error) {
    const failure = knownFailure(error)
    return { ok: false, tools: [], error: failure?.message ?? (error instanceof Error ? error.message : String(error)), stderr: null, at: now(), ...(failure ? { failure: failure.failure } : {}) }
  }
  const seconds = Math.round(timeoutMs / 1000)
  const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new ProbeError(`${seconds} 秒内没有回应`, { stage: null, cause: { kind: 'timeout', seconds } })), timeoutMs).unref())
  try {
    const tools = await Promise.race([listTools(connection.exchange, connection.notify), timer])
    return { ok: true, tools, error: null, stderr: connection.stderr(), at: now() }
  } catch (error) {
    const failure = knownFailure(error)
    // A remote server that refuses for want of a sign-in says so, for the settings page to offer one.
    return {
      ok: false, tools: [], error: failure?.message ?? (error instanceof Error ? error.message : String(error)), stderr: connection.stderr(), at: now(),
      ...(failure ? { failure: failure.failure } : {}),
      ...(connection.refused() === 401 ? { signInRequired: true } : {})
    }
  } finally {
    await connection.close()
  }
}

async function request(exchange: Exchange, message: Message, stage: McpProbeStage): Promise<Message | null> {
  try {
    return await exchange(message)
  } catch (error) {
    if (error instanceof TransportError) throw failedCause(stage, error.failure)
    throw error
  }
}

async function listTools(exchange: Exchange, notify: (message: Message) => Promise<void>): Promise<McpProbe['tools']> {
  const init = await request(exchange, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'antumi', version: '1' } } }, 'initialize')
  if (!init) throw failedCause('initialize', { kind: 'closed' })
  failed(init, 'initialize')
  await notify({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const tools: McpProbe['tools'] = []
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const reply = await request(exchange, { jsonrpc: '2.0', id: 2 + page, method: 'tools/list', params: cursor ? { cursor } : {} }, 'listTools')
    if (!reply) throw failedCause('listTools', { kind: 'closed' })
    failed(reply, 'listTools')
    const result = reply?.result
    const listed = result && typeof result === 'object' && 'tools' in result && Array.isArray(result.tools) ? result.tools : []
    for (const tool of listed) {
      if (tool && typeof tool === 'object' && 'name' in tool && typeof tool.name === 'string') {
        tools.push({ name: tool.name, description: 'description' in tool && typeof tool.description === 'string' ? tool.description.slice(0, 500) : '' })
      }
    }
    const next = result && typeof result === 'object' && 'nextCursor' in result && typeof result.nextCursor === 'string' ? result.nextCursor : undefined
    if (!next) break
    cursor = next
  }
  return tools
}

function failed(reply: Message, stage: McpProbeStage): void {
  const error = reply.error
  if (error && typeof error === 'object') {
    const message = 'message' in error && typeof error.message === 'string' ? error.message : JSON.stringify(error)
    throw failedCause(stage, { kind: 'rpc', message })
  }
}

type Connection = { exchange: Exchange; notify: (message: Message) => Promise<void>; stderr: () => string | null; refused: () => number | null; close: () => Promise<void> }

function openCommand(transport: Extract<ResolvedMcpServer['transport'], { type: 'stdio' }>, fromPlugin: boolean): Connection {
  // Its own process group, so what npx started goes with it.
  // npx and the like are .cmd shims on Windows, read for what they run.
  const cwd = transport.cwd ?? os.homedir()
  let launch
  try {
    launch = planLaunch(transport.command, transport.args, cwd, { ...(fromPlugin ? pluginEnvironment([], process.env) : process.env), ...transport.env })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new ProbeError(`启动不了 ${transport.command}：${detail}`, { stage: null, cause: { kind: 'launch', command: transport.command, detail } })
  }
  const child = spawn(launch.file, launch.args, { cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-STDERR_LIMIT) })
  const waiting = new Map<unknown, (message: Message | null) => void>()
  let ended: ProbeError | null = null
  const end = (error: ProbeError) => {
    ended ??= error
    for (const resolve of waiting.values()) resolve(null)
    waiting.clear()
  }
  child.on('error', (error) => end(new ProbeError(`启动不了 ${transport.command}：${error.message}`, { stage: null, cause: { kind: 'launch', command: transport.command, detail: error.message } })))
  child.on('exit', (code) => end(new ProbeError(`进程退出了（${code ?? '信号'}）`, { stage: null, cause: { kind: 'exited', code } })))
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let message: unknown
    try { message = JSON.parse(line) } catch { return }
    if (!message || typeof message !== 'object' || !('id' in message)) return
    waiting.get(message.id)?.(Object.fromEntries(Object.entries(message)))
    waiting.delete(message.id)
  })
  const write = (message: Message) => new Promise<void>((resolve) => {
    if (!child.stdin.writable) return resolve()
    child.stdin.write(`${JSON.stringify(message)}\n`, () => resolve())
  })
  return {
    exchange: async (message) => {
      if (ended) throw ended
      const reply = new Promise<Message | null>((resolve) => waiting.set(message.id, resolve))
      await write(message)
      const answered = await reply
      if (!answered && ended) throw ended
      return answered
    },
    notify: write,
    stderr: () => stderr.trim() || null,
    refused: () => null,
    close: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM')
        else child.kill()
      } catch {
        child.kill()
      }
    }
  }
}

function openHttp(transport: Extract<ResolvedMcpServer['transport'], { type: 'http' }>): Connection {
  // The sign-in's token goes as the bearer token; a request header the user set is kept beside it.
  const session = new McpHttpSession(transport.url, transport.auth ? { ...transport.headers, Authorization: `Bearer ${transport.auth.access}` } : transport.headers)
  return {
    exchange: async (message) => {
      let reply: Message | null = null
      let transportFailure: McpHttpFailure | null = null
      // A refused request is answered with an error as well as thrown: the answer says which step.
      const sent = session.send(message, (received) => { if (received.id === message.id) reply = received }, undefined, (failure) => { transportFailure = failure })
      await sent.catch((error: unknown) => {
        if (transportFailure) throw new TransportError(legacyCause(transportFailure), transportFailure)
        if (!reply) throw error
      })
      return reply
    },
    notify: async (message) => {
      let transportFailure: McpHttpFailure | null = null
      try {
        await session.send(message, () => {}, undefined, (failure) => { transportFailure = failure })
      } catch (error) {
        if (transportFailure) throw new TransportError(error instanceof Error ? error.message : String(error), transportFailure)
        throw error
      }
    },
    stderr: () => null,
    refused: () => session.refused(),
    close: () => session.close()
  }
}
