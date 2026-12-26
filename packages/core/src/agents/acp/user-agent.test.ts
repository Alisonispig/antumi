import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLineDecoder } from '@antumi/protocol/node'
import type { ChatDriver } from '../../chat-driver'
import { until } from '../../fake-connection'
import { AcpDriver } from './acp-driver'
import { acp } from './user-agent-adapter'
import { userAgentDialect } from './user-agent-dialect'

const FAKE = fileURLToPath(new URL('../../fixtures/fake-acp-agent.mjs', import.meta.url))
const launch = { providerSessionId: null, resume: false, handoffPath: null, extraProjects: [] }

describe('an agent the user added', () => {
  let dir: string
  const running: ChildProcess[] = []
  beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-user-agent-')) })
  afterEach(async () => {
    await Promise.all(running.splice(0).map((child) => new Promise((resolve) => { if (child.exitCode !== null) resolve(null); else { child.once('exit', resolve); child.kill() } })))
    rmSync(dir, { recursive: true, force: true })
  })

  // The driver over the fake agent's real process, as the daemon would carry their frames.
  function chat(args: string[], resume: string | null = null) {
    const command = acp.command({ ...launch, acpAgent: { name: 'Mine', command: process.execPath, args: [FAKE, ...args], env: { FAKE_ACP_LOG: path.join(dir, 'log') } } })
    const child = spawn(command.command, command.args, { cwd: dir, env: { ...process.env, ...command.env }, stdio: ['pipe', 'pipe', 'inherit'] })
    running.push(child)
    const driver: ChatDriver = acp.createDriver('stage', { cwd: dir, extraDirs: [], resume, preferred: { permissionMode: 'ask' }, acpAgent: { name: 'Mine', messageOnly: () => false } })
    const write = (frames: readonly unknown[], ref?: string) => {
      for (const frame of frames) {
        driver.apply({ dir: 'out', at: Date.now(), frame, ...(ref ? { ref } : {}) })
        child.stdin.write(`${JSON.stringify(frame)}\n`)
      }
      const due = driver.due()
      if (due.length) write(due)
    }
    child.stdout.on('data', createLineDecoder((line) => { driver.apply({ dir: 'in', at: Date.now(), frame: JSON.parse(line) }); write([]) }))
    write([])
    const items = () => JSON.stringify(driver.items.list())
    return { driver, items, say: (text: string) => write([driver.send(text).wire], text), write, shows: (text: string) => until(() => items().includes(text) ? true : undefined, 10_000), ready: () => until(() => driver.ready() || undefined, 10_000), idle: () => until(() => driver.activity() === 'idle' || undefined, 10_000) }
  }
  const received = () => readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n').map((line): { dir?: string; frame?: { method?: string } } => JSON.parse(line)).flatMap((entry) => entry.dir === 'in' ? entry.frame?.method ?? 'answer' : [])

  it('leaves refusing for good to the user where the agent offers no other way to refuse', () => {
    const driver = new AcpDriver(userAgentDialect('Mine'), 'stage', { cwd: dir, extraDirs: [], resume: null })
    const receive = (frame: object) => driver.apply({ dir: 'in', at: 1, frame: { jsonrpc: '2.0', ...frame } })
    const send = (frames: readonly unknown[]) => frames.forEach((frame) => driver.apply({ dir: 'out', at: 1, frame }))
    send(driver.due())
    receive({ id: 'acp-init', result: { protocolVersion: 1, agentCapabilities: {} } })
    send(driver.due())
    receive({ id: 'acp-session', result: { sessionId: 's' } })
    send([driver.send('go').wire])
    const yes = { optionId: 'yes', name: 'Allow', kind: 'allow_once' }
    const ask = (id: number, options: object[]) => {
      receive({ id, method: 'session/request_permission', params: { sessionId: 's', toolCall: { toolCallId: `call-${id}`, title: 'Run', kind: 'execute' }, options } })
      const item = driver.items.list().findLast((each) => each.kind === 'approval')
      if (item?.kind !== 'approval') throw new Error('no approval')
      return item.requestId
    }
    const outcome = (answer: object) => [expect.objectContaining({ result: { outcome: answer } })]
    const never = ask(7, [yes, { optionId: 'never', name: 'Always reject', kind: 'reject_always' }])
    expect(() => driver.respond(never, { decision: 'deny' })).toThrow(expect.objectContaining({ reason: 'chat-option-invalid' }))
    expect(driver.respond(never, { decision: 'deny', choice: 'never' })).toEqual(outcome({ outcome: 'selected', optionId: 'never' }))
    expect(driver.respond(ask(8, [yes, { optionId: 'no', name: 'Reject', kind: 'reject_once' }]), { decision: 'deny' })).toEqual(outcome({ outcome: 'selected', optionId: 'no' }))
    expect(driver.respond(ask(9, [yes]), { decision: 'deny' })).toEqual(outcome({ outcome: 'cancelled' }))
  })

  it('needs to be told which one', () => {
    expect(() => acp.command(launch)).toThrow(expect.objectContaining({ reason: 'acp-agent-unknown' }))
  })

  it('chats, lists its models, asks, stops and goes on in another process', async () => {
    const state = `--state=${path.join(dir, 'state')}`
    const first = chat([state, '--resume', '--models=small,large'])
    await first.ready()
    expect(first.driver.items.list().findLast((item) => item.kind === 'state')).toMatchObject({ model: 'small', models: [{ id: 'small' }, { id: 'large' }] })
    first.say('hello')
    await first.shows('echo: ')
    await first.idle()
    for (const [decision, word, choice] of [['allow', 'allowed: ', 'allow'], ['deny', 'rejected: ', 'reject']] as const) {
      first.say(`${word}[approve]`)
      const request = await until(() => first.driver.items.list().find((item) => item.kind === 'approval' && item.resolution === null), 10_000)
      if (request.kind !== 'approval') throw new Error('no approval')
      first.write(first.driver.respond(request.requestId, { decision, choice }))
      await first.idle()
      expect(first.items()).toContain(`${word}${word}[approve]`)
    }
    first.say('wait [slow]')
    await first.shows('working')
    first.write(first.driver.interrupt())
    await first.idle()

    const id = first.driver.providerSessionId()
    const second = chat([state, '--resume'], id)
    await second.ready()
    expect(second.driver.providerSessionId()).toBe(id)
    expect(received()).toEqual(['initialize', 'session/new', 'session/prompt', 'session/prompt', 'answer', 'session/prompt', 'answer', 'session/prompt', 'session/cancel', 'initialize', 'session/resume'])
  })
})
