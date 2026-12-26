import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { AcpAgentId, acpCommandProblem, agentDescriptor, type AcpAgent, type AcpAgentConfig, type AcpAgentEnvInput, type AcpAgentInput, type AcpAgentTest, type AcpAgentTestInput } from '@antumi/protocol'
import { commandExists, readJsonIfExists, writePrivateJson } from '@antumi/protocol/node'
import { checkAcpAgentIcon } from './acp-agent-icon'
import { probeAcpAgent } from './acp-agent-probe'
import { buildActiveAgentChildEnv } from './agent-proxy'
import type { CredentialStore } from './credential-store'
import { Rejection } from './rejection'

// As the file keeps one, with nothing secret in it. Its variables, names and values, are one
// credential, a new one (keyRef) for each change: written first, then the file naming it, then the
// old one dropped, so a failure midway never pairs a command with another's variables.
const Saved = z.object({
  id: AcpAgentId,
  name: z.string(),
  icon: z.string().nullable(),
  messageOnly: z.boolean(),
  command: z.string(),
  args: z.array(z.string()),
  keyRef: z.string().nullable(),
  revision: z.number().int(),
  createdAt: z.number(),
  updatedAt: z.number(),
  removedAt: z.number().nullable()
})
type Saved = z.infer<typeof Saved>
const SavedFile = z.object({ version: z.literal(1), agents: z.array(Saved) })
const CREDENTIALS = 'acp-agent'

// One without its status, which takes a look at the disk.
export type AcpAgentRecord = Omit<AcpAgent, 'status'>
export type AcpAgentLaunch = { name: string; command: string; args: string[]; env: Record<string, string> }

// The agents the user added by a command that speaks ACP: settings in one file, variables in the
// credential store. Changes run one at a time. With none, nothing runs and nothing is written.
export class AcpAgentStore {
  private agents: Saved[] = []
  // The file is there but could not be read: neither it nor the variables it names are touched until it is fixed.
  private unreadable = false
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly credentials: CredentialStore,
    private readonly host: {
      // Whether a conversation still names it, which keeps its name and icon once it is removed.
      used: (id: string) => boolean
      changed?: (agent: AcpAgent) => void
      // Once it is gone from the list: what still runs it is to stop.
      removed?: (id: string) => Promise<void>
    }
  ) {}

  async load(): Promise<void> {
    this.unreadable = true
    this.agents = []
    try {
      const raw = await readJsonIfExists(this.file)
      if (raw !== undefined) {
        const parsed = SavedFile.safeParse(raw)
        if (!parsed.success) {
          console.error(`[antumi-core] ${this.file} is not a list of ACP agents; leaving it and its variables alone until it is fixed`)
          return
        }
        this.agents = parsed.data.agents
      }
    } catch (error) {
      console.error(`[antumi-core] cannot read ${this.file}:`, error instanceof Error ? error.message : error)
      return
    }
    this.unreadable = false
    const kept = this.agents.filter((agent) => agent.removedAt === null || this.host.used(agent.id))
    if (kept.length < this.agents.length) {
      await this.write(kept).catch((error: unknown) => console.error(`[antumi-core] cannot write ${this.file}:`, error instanceof Error ? error.message : error))
    }
    // Variables an edit wrote but never got to name, or failed to drop.
    const named = new Set(this.agents.map((agent) => agent.keyRef))
    for (const ref of this.credentials.instances(CREDENTIALS)) if (!named.has(ref)) await this.drop(ref)
  }

  // Every one, those removed that are still kept among them.
  all(): AcpAgent[] {
    return this.agents.map((saved) => this.shown(saved))
  }

  // Reads memory alone, so it may be asked for every row of a list. Null for one that never was, or is gone.
  get(id: string): AcpAgentRecord | null {
    const saved = this.agents.find((each) => each.id === id)
    return saved ? record(saved) : null
  }

  // One that can still be used; rejects one that never was, or was removed.
  available(id: string): AcpAgentRecord {
    return record(this.require(id))
  }

  config(id: string): AcpAgentConfig {
    return this.configured(this.require(id))
  }

  // What starts it, variables included: for whatever runs it, never for a client.
  launch(id: string): AcpAgentLaunch {
    const saved = this.require(id)
    const env = this.envOf(saved)
    if (saved.keyRef && !env) throw new Rejection('acp-agent-env-missing', `读不到「${saved.name}」已保存的环境变量，请在设置里重新填写`)
    return { name: saved.name, command: saved.command, args: [...saved.args], env: { ...env } }
  }

  save(input: AcpAgentInput): Promise<AcpAgentConfig> {
    return this.serially(async () => {
      this.checkWritable()
      const previous = input.id === undefined ? null : this.require(input.id)
      checkCommand(input.command)
      const icon = input.icon ? checkAcpAgentIcon(input.icon) : input.icon === null ? null : previous?.icon ?? null
      const before = previous && this.envOf(previous)
      const env = resolveEnv(input.env, before ?? {})
      const now = Date.now()
      const id = previous?.id ?? randomUUID()
      const revision = (previous?.revision ?? 0) + 1
      const names = Object.keys(env)
      const kept = before !== null && JSON.stringify(before) === JSON.stringify(env)
      const keyRef = names.length === 0 ? null : kept && previous ? previous.keyRef : `${id}.${revision}`
      if (keyRef !== null && keyRef !== previous?.keyRef) await this.credentials.set(CREDENTIALS, keyRef, { kind: 'env', payload: env, account: null, updatedAt: now })
      const saved: Saved = {
        id, name: input.name, icon, messageOnly: input.messageOnly, command: input.command, args: [...input.args],
        keyRef, revision, createdAt: previous?.createdAt ?? now, updatedAt: now, removedAt: null
      }
      await this.write(previous ? this.agents.map((each) => (each.id === id ? saved : each)) : [...this.agents, saved])
      if (previous?.keyRef && previous.keyRef !== keyRef) await this.drop(previous.keyRef)
      const config = this.configured(saved)
      this.host.changed?.(this.shown(saved))
      return config
    })
  }

  async remove(id: string): Promise<void> {
    await this.serially(async () => {
      this.checkWritable()
      const saved = this.require(id)
      const now = Date.now()
      const removed: Saved = { ...saved, command: '', args: [], keyRef: null, updatedAt: now, removedAt: now }
      await this.write(this.host.used(id) ? this.agents.map((each) => (each.id === id ? removed : each)) : this.agents.filter((each) => each.id !== id))
      if (saved.keyRef) await this.drop(saved.keyRef)
      this.host.changed?.(this.shown(removed))
    })
    // It is removed either way; a process that would not stop is refused every message from here on.
    await this.host.removed?.(id).catch((error: unknown) => console.error('[antumi-core] stopping a removed ACP agent failed:', error instanceof Error ? error.message : error))
  }

  // As the form has it now, saved or not.
  async test(input: AcpAgentTestInput): Promise<AcpAgentTest> {
    checkCommand(input.command)
    const saved = input.id === undefined ? null : this.require(input.id)
    return probeAcpAgent({ command: input.command, args: input.args, env: resolveEnv(input.env, (saved && this.envOf(saved)) ?? {}) })
  }

  private shown(saved: Saved): AcpAgent {
    const found = saved.removedAt === null && commandExists(saved.command, tmpdir(), buildActiveAgentChildEnv('acp', this.envOf(saved) ?? {}))
    return { ...record(saved), status: found ? 'ready' : 'missing' }
  }

  private configured(saved: Saved): AcpAgentConfig {
    return { ...this.shown(saved), command: saved.command, args: [...saved.args], env: Object.keys(this.envOf(saved) ?? {}) }
  }

  private envOf(saved: Saved): Record<string, string> | null {
    return saved.keyRef === null ? {} : this.credentials.get(CREDENTIALS, saved.keyRef)?.payload ?? null
  }

  private require(id: string): Saved {
    const saved = this.agents.find((each) => each.id === id)
    if (!saved) throw new Rejection('acp-agent-unknown', '没有这个自定义智能体，它可能已被删除')
    if (saved.removedAt !== null) throw new Rejection('acp-agent-removed', `「${saved.name}」已被删除，不能继续使用。可以把会话移交给其他智能体`)
    return saved
  }

  // Saving would write the file over with what was read of it, nothing.
  private checkWritable(): void {
    if (this.unreadable) throw new Rejection('acp-agents-unreadable', `读不了自定义智能体的配置文件 ${this.file}，为了不覆盖里面的内容，暂时不能修改。修好或删除这个文件后重启 Antumi 再试`)
  }

  private async drop(ref: string): Promise<void> {
    await this.credentials.delete(CREDENTIALS, ref).catch(() => {})
  }

  private serially<T>(action: () => Promise<T>): Promise<T> {
    const result = this.chain.catch(() => {}).then(action)
    this.chain = result
    return result
  }

  private async write(agents: Saved[]): Promise<void> {
    await writePrivateJson(this.file, { version: 1, agents })
    this.agents = agents
  }
}

function record({ id, name, icon, messageOnly, createdAt, updatedAt, removedAt }: Saved): AcpAgentRecord {
  return { id, name, icon, modes: [...agentDescriptor('acp').startModes], messageOnly, createdAt, updatedAt, removedAt }
}

function checkCommand(command: string): void {
  if (acpCommandProblem(command, process.platform === 'win32')) {
    throw new Rejection('acp-agent-command-relative', '启动命令要填命令名（如 gemini）或完整的绝对路径，不能用相对路径或 ~；参数请逐项填在参数里')
  }
}

function resolveEnv(input: readonly AcpAgentEnvInput[], saved: Readonly<Record<string, string>>): Record<string, string> {
  // Windows takes PATH and Path for one variable.
  const names = input.map(({ name }) => process.platform === 'win32' ? name.toUpperCase() : name)
  const repeated = names.findIndex((name, index) => names.indexOf(name) !== index)
  if (repeated >= 0) throw new Rejection('acp-agent-env-duplicate', `环境变量 ${input[repeated]?.name} 填了两次`)
  return Object.fromEntries(input.map(({ name, value }) => {
    const kept = value ?? (Object.hasOwn(saved, name) ? saved[name] : undefined)
    if (kept === undefined) throw new Rejection('acp-agent-env-missing', `环境变量 ${name} 还没有填值`)
    return [name, kept]
  }))
}
