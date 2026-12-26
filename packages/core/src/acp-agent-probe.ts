import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { AcpAgentTest } from '@antumi/protocol'
import { createLineDecoder, planLaunch, type Launch } from '@antumi/protocol/node'
import { OutputTail, withoutValues } from './acp-agent-output'
import { buildActiveAgentChildEnv, refreshActiveAgentProxy } from './agent-proxy'
import { AcpDriver, Initialized } from './agents/acp/acp-driver'
import { userAgentDialect } from './agents/acp/user-agent-dialect'

const TIMEOUT_MS = 25_000
const TERM_GRACE_MS = 2000
// What a program that is not an agent may print before it is taken for one.
const MAX_STDOUT = 1024 * 1024
const INIT = z.looseObject({ id: z.string(), method: z.literal('initialize') })
const Answer = z.looseObject({ id: z.union([z.string(), z.number()]), method: z.undefined().optional(), result: z.unknown().optional(), error: z.looseObject({ message: z.string() }).optional() })
const Info = z.looseObject({ agentInfo: z.looseObject({ name: z.string().nullish(), title: z.string().nullish(), version: z.string().nullish() }).nullish() })
const OtherVersion = z.looseObject({ protocolVersion: z.number().int() })

// Ends the process and all it started, and resolves once they are gone. On POSIX it leads a group
// of its own, whose other members outlive it unless they are ended too.
async function endTree(child: ChildProcess): Promise<void> {
  const { pid } = child
  if (pid === undefined) return
  const exited = child.exitCode !== null || child.signalCode !== null
  const gone = exited ? Promise.resolve() : new Promise<void>((resolve) => { child.once('exit', () => resolve()) })
  const within = (ms: number) => {
    let timer: NodeJS.Timeout | undefined
    return Promise.race([gone, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })]).finally(() => clearTimeout(timer))
  }
  child.stdin?.end()
  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        .on('error', () => { child.kill(); resolve() }).on('exit', () => resolve())
    })
    return within(TERM_GRACE_MS)
  }
  const signal = (name: NodeJS.Signals) => { try { process.kill(-pid, name) } catch { /* None of them is left. */ } }
  signal('SIGTERM')
  await within(TERM_GRACE_MS)
  signal('SIGKILL')
  await within(TERM_GRACE_MS)
}

// Runs a user's agent as far as ACP's initialize, as a chat would start it (its PATH, proxy and
// variables), and ends it. No session is opened, and it runs in an empty folder that goes with it.
export async function probeAcpAgent(agent: { command: string; args: readonly string[]; env: Readonly<Record<string, string>> }, timeoutMs = TIMEOUT_MS): Promise<AcpAgentTest> {
  await refreshActiveAgentProxy()
  const cwd = await mkdtemp(path.join(tmpdir(), 'antumi-acp-test-'))
  try {
    let launch: Launch
    try {
      launch = planLaunch(agent.command, agent.args, cwd, buildActiveAgentChildEnv('acp', agent.env))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return reason === 'command-not-found' ? { ok: false, reason: 'not-found', detail: null } : { ok: false, reason: 'failed', detail: withoutValues(reason, agent.env) }
    }
    return await initialize(launch, cwd, agent.env, timeoutMs)
  } finally {
    // Windows may hold the folder a moment longer; the system clears its temporary files.
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

async function initialize(launch: Launch, cwd: string, env: Readonly<Record<string, string>>, timeoutMs: number): Promise<AcpAgentTest> {
  const child = spawn(launch.file, launch.args, { cwd, env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' })
  const stderr = new OutputTail(env)
  // Lines that are no JSON-RPC: said by a program that is not an agent, or a banner before one.
  const other = new OutputTail(env)
  let strayed = false
  const printed = () => stderr.detail() ?? other.detail()
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<AcpAgentTest>((resolve) => {
      const fail = (reason: Extract<AcpAgentTest, { ok: false }>['reason'], detail = printed(), exitCode?: number | null) =>
        resolve({ ok: false, reason, detail, ...(exitCode !== undefined ? { exitCode } : {}) })
      timer = setTimeout(() => fail(strayed ? 'not-acp' : 'timeout'), timeoutMs)
      child.on('error', (error) => fail('code' in error && error.code === 'ENOENT' ? 'not-found' : 'failed', withoutValues(error.message, env)))
      // Its last words may still be on the way, but a process it left behind can hold the pipes open.
      const ended = (code: number | null) => fail(code === 0 && strayed ? 'not-acp' : 'exited', printed(), code)
      child.on('close', ended)
      child.on('exit', (code) => { setTimeout(() => ended(code), 300) })
      child.stdin.on('error', () => {})
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => stderr.add(chunk))

      // The very frame a chat opens with.
      const frame = INIT.parse(new AcpDriver(userAgentDialect(''), 'test', { cwd, extraDirs: [], resume: null }).due()[0])
      let bytes = 0
      const decode = createLineDecoder((line) => {
        if (!line.trim()) return
        let json: unknown
        try { json = JSON.parse(line) } catch { json = undefined }
        const answer = Answer.safeParse(json)
        if (!answer.success || answer.data.id !== frame.id) {
          // Its own requests and notifications are ACP too; anything else is not.
          if (!z.looseObject({ method: z.string() }).safeParse(json).success) { strayed = true; other.add(`${line}\n`) }
          return
        }
        if (answer.data.error) return fail('failed', withoutValues(answer.data.error.message, env))
        const init = Initialized.safeParse(answer.data.result)
        if (!init.success) {
          const version = OtherVersion.safeParse(answer.data.result).data?.protocolVersion
          return version === undefined ? fail('not-acp') : fail('failed', `ACP protocolVersion ${version}`)
        }
        const info = Info.safeParse(answer.data.result).data?.agentInfo
        const capabilities = init.data.agentCapabilities
        const said = (value: string | null | undefined) => value ? withoutValues(value, env) : null
        resolve({
          ok: true, name: said(info?.title ?? info?.name), version: said(info?.version),
          canResume: Boolean(capabilities?.loadSession || capabilities?.sessionCapabilities?.resume),
          images: capabilities?.promptCapabilities?.image ?? false
        })
      })
      child.stdout.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > MAX_STDOUT) fail('not-acp')
        else decode(chunk)
      })
      child.stdin.write(`${JSON.stringify(frame)}\n`)
    })
  } finally {
    clearTimeout(timer)
    await endTree(child)
    child.stdout.destroy()
    child.stderr.destroy()
  }
}
