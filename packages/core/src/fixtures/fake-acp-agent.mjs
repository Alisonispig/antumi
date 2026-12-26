#!/usr/bin/env node
// A fake agent that speaks ACP over stdio, for tests and for trying the app by hand. Plain Node, no
// dependencies: `node fake-acp-agent.mjs [switches]`. Every switch is also a variable: --log=x is
// FAKE_ACP_LOG=x, --stop-hard is FAKE_ACP_STOP_HARD=1.
//
// By default it answers each prompt with "echo: " and exactly the text it was sent.
//
//   --log=FILE       append a JSON line for the start ({ event: 'start', pid, cwd, args, env: names
//                    only }), for every frame ({ dir: 'in' | 'out', frame }) and for the end
//   --name=NAME      agentInfo.name (default fake-acp)
//   --version=V      agentInfo.version (default 1.0.0)
//   --models=a,b     list these models, the first selected, as the session's model option
//   --ask-mode       list one permission mode, ask, as the agents Antumi knows do
//   --images         take images
//   --commands       announce one slash command, /hello
//
//   --resume         support session/resume
//   --load           support session/load, replaying what --state kept of the session
//   --state=FILE     keep sessions here, so another process can go on with one; an unknown id is then
//                    refused (without it, any id is taken)
//
//   --approve        ask session/request_permission in every prompt before answering: the reply then opens
//                    with "allowed: " or "rejected: "; an answer of cancelled ends the turn as cancelled
//   --slow=MS        take this long to answer, saying "working" first; session/cancel ends it
//   In a prompt's own text: [approve] and [slow] do so for that prompt ([slow] is 60 s unless --slow
//   says), [crash] exits with code 3 mid-turn.
//
//   --exit=CODE      exit at once with this code
//   --stderr=TEXT    print this to stderr at the start
//   --stderr-env=N   print variable N's value to stderr at the start
//   --silent         read, never answer
//   --not-acp        print plain text instead of ACP
//   --protocol=N     answer initialize with this protocolVersion
//   --fail-init=TEXT refuse initialize with this error
//   --child          start a child process that outlives it, its pid logged as { event: 'child' }
//   --stop-hard      ignore SIGTERM and the end of stdin
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
function option(name) {
  const flag = args.find((each) => each === `--${name}` || each.startsWith(`--${name}=`))
  if (flag) return flag.includes('=') ? flag.slice(flag.indexOf('=') + 1) : '1'
  return process.env[`FAKE_ACP_${name.replaceAll('-', '_').toUpperCase()}`]
}

const logFile = option('log')
const log = (entry) => { if (logFile) appendFileSync(logFile, `${JSON.stringify(entry)}\n`) }
log({ event: 'start', pid: process.pid, cwd: process.cwd(), args, env: Object.keys(process.env).sort() })
process.on('exit', (code) => log({ event: 'exit', code }))

if (option('stop-hard')) {
  process.on('SIGTERM', () => {})
  setInterval(() => {}, 1000)
}
if (option('child')) {
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setTimeout(() => {}, 120000)"], { stdio: 'inherit' })
  child.unref()
  log({ event: 'child', pid: child.pid })
}
if (option('stderr')) process.stderr.write(`${option('stderr')}\n`)
if (option('stderr-env')) process.stderr.write(`value: ${process.env[option('stderr-env')]}\n`)
// exitCode rather than exit(), so what was printed is flushed first.
if (option('exit') !== undefined) process.exitCode = Number(option('exit'))
else if (option('not-acp')) {
  process.stdout.write('Welcome to a program that is not an agent.\n')
  createInterface({ input: process.stdin }).on('line', () => process.stdout.write('I do not understand.\n'))
} else serve()

function serve() {
  const stateFile = option('state')
  const models = option('models')?.split(',').filter(Boolean) ?? []
  // Per session: the model picked, its turns ({ user, reply }), and what ends the running prompt.
  const sessions = new Map(stateFile && existsSync(stateFile) ? Object.entries(JSON.parse(readFileSync(stateFile, 'utf8'))) : [])
  const cancels = new Map()
  const asked = new Map()
  let serial = 0

  const send = (frame) => {
    const whole = { jsonrpc: '2.0', ...frame }
    log({ dir: 'out', frame: whole })
    process.stdout.write(`${JSON.stringify(whole)}\n`)
  }
  const update = (sessionId, body) => send({ method: 'session/update', params: { sessionId, update: body } })
  const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  const save = () => { if (stateFile) writeFileSync(stateFile, JSON.stringify(Object.fromEntries(sessions))) }
  const config = (session) => {
    const configOptions = [
      ...(option('ask-mode') ? [{ id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'ask', options: [{ value: 'ask', name: 'Ask' }] }] : []),
      ...(models.length ? [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: session.model, options: models.map((value) => ({ value, name: value })) }] : [])
    ]
    return configOptions.length ? { configOptions } : {}
  }
  const opened = (sessionId) => {
    if (option('commands')) setImmediate(() => update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'hello', description: 'Say hello' }] }))
  }
  // Waits, or until the prompt is cancelled: whether it was.
  const wait = (sessionId, ms) => new Promise((resolve) => {
    const timer = setTimeout(() => { cancels.delete(sessionId); resolve(false) }, ms)
    cancels.set(sessionId, () => { clearTimeout(timer); cancels.delete(sessionId); resolve(true) })
  })
  const ask = (sessionId, text) => new Promise((resolve) => {
    const id = `ask-${++serial}`
    asked.set(id, resolve)
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `call-${serial}`, title: 'Fake action', kind: 'execute', status: 'pending', rawInput: { command: 'fake-action' } })
    send({ id, method: 'session/request_permission', params: {
      sessionId,
      toolCall: { toolCallId: `call-${serial}`, title: `Fake action for: ${text.slice(0, 80)}`, kind: 'execute', status: 'pending', rawInput: { command: 'fake-action' } },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }]
    } })
  })

  async function prompt(id, { sessionId, prompt: blocks }) {
    const session = sessions.get(sessionId)
    const text = blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    const end = (stopReason) => send({ id, result: { stopReason } })
    if (text.includes('[crash]')) process.exit(3)
    if (option('slow') || text.includes('[slow]')) {
      say(sessionId, 'working\n')
      if (await wait(sessionId, Number(option('slow') ?? 60_000))) return end('cancelled')
    }
    let reply = `echo: ${text}`
    if (option('approve') || text.includes('[approve]')) {
      const callId = `call-${serial + 1}`
      const outcome = await ask(sessionId, text)
      if (outcome?.outcome === 'cancelled') return end('cancelled')
      const allowed = outcome?.optionId === 'allow'
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: allowed ? 'completed' : 'failed' })
      reply = `${allowed ? 'allowed' : 'rejected'}: ${text}`
    }
    say(sessionId, reply)
    session.turns.push({ user: text, reply })
    save()
    end('end_turn')
  }

  // Null once refused.
  function restore(id, sessionId) {
    if (!sessions.has(sessionId)) {
      if (stateFile) { send({ id, error: { code: -32602, message: `Session not found: ${sessionId}` } }); return null }
      sessions.set(sessionId, { model: models[0] ?? null, turns: [] })
    }
    return sessions.get(sessionId)
  }

  const methods = {
    initialize(id) {
      if (option('fail-init')) return send({ id, error: { code: -32603, message: option('fail-init') } })
      send({ id, result: {
        protocolVersion: Number(option('protocol') ?? 1),
        agentInfo: { name: option('name') ?? 'fake-acp', version: option('version') ?? '1.0.0' },
        agentCapabilities: {
          loadSession: Boolean(option('load')),
          promptCapabilities: { image: Boolean(option('images')) },
          ...(option('resume') ? { sessionCapabilities: { resume: {} } } : {})
        },
        authMethods: []
      } })
    },
    'session/new'(id) {
      const sessionId = randomUUID()
      sessions.set(sessionId, { model: models[0] ?? null, turns: [] })
      save()
      send({ id, result: { sessionId, ...config(sessions.get(sessionId)) } })
      opened(sessionId)
    },
    'session/resume'(id, { sessionId }) {
      const session = restore(id, sessionId)
      if (session) { send({ id, result: config(session) }); opened(sessionId) }
    },
    'session/load'(id, { sessionId }) {
      const session = restore(id, sessionId)
      if (!session) return
      for (const { user, reply } of session.turns) {
        update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: user } })
        say(sessionId, reply)
      }
      send({ id, result: config(session) })
      opened(sessionId)
    },
    'session/set_config_option'(id, { sessionId, configId, value }) {
      const session = sessions.get(sessionId)
      if (option('ask-mode') && configId === 'mode' && value === 'ask') return send({ id, result: config(session) })
      if (configId !== 'model' || !models.includes(value)) return send({ id, error: { code: -32602, message: `No such option: ${configId}=${value}` } })
      session.model = value
      save()
      send({ id, result: config(session) })
    },
    'session/prompt': (id, params) => { void prompt(id, params) },
    'session/cancel'(_id, { sessionId }) { cancels.get(sessionId)?.() }
  }

  const input = createInterface({ input: process.stdin })
  input.on('line', (line) => {
    if (!line.trim()) return
    const frame = JSON.parse(line)
    log({ dir: 'in', frame })
    if (option('silent')) return
    if (frame.method === undefined) {
      asked.get(frame.id)?.(frame.result?.outcome)
      asked.delete(frame.id)
    } else if (Object.hasOwn(methods, frame.method)) methods[frame.method](frame.id, frame.params ?? {})
    else if (frame.id !== undefined) send({ id: frame.id, error: { code: -32601, message: `Method not found: ${frame.method}` } })
  })
  input.on('close', () => { if (!option('stop-hard')) process.exit(0) })
}
