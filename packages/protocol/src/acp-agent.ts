import { z } from 'zod'

// An agent the user added by the command that speaks ACP over stdio: one instance of the kind whose
// descriptor is userDefined. Core keeps it and hands it out, so no client is built with it.

export const AcpAgentId = z.string().uuid()
export type AcpAgentId = z.infer<typeof AcpAgentId>

// The one a conversation runs, under its name now, or its last one once removed.
export const AcpAgentRef = z.object({ id: AcpAgentId, name: z.string() })
export type AcpAgentRef = z.infer<typeof AcpAgentRef>

// What every client may see of it, phones included: nothing of its command or variables, not even
// that it has any.
export const AcpAgent = z.object({
  id: AcpAgentId,
  name: z.string(),
  // A PNG data URL; null, the kind's own mark.
  icon: z.string().nullable(),
  // The permission modes a conversation may start in. Clients go by this, not by the descriptor.
  modes: z.array(z.string()),
  // Its messages carry only what the user wrote: no notes, tools or folders of Antumi's.
  messageOnly: z.boolean(),
  // missing: its command is nowhere on the search path.
  status: z.enum(['ready', 'missing']).catch('ready'),
  createdAt: z.number(),
  updatedAt: z.number(),
  // Kept once removed only while a conversation names it: it is shown there, and starts no more.
  removedAt: z.number().nullable()
})
export type AcpAgent = z.infer<typeof AcpAgent>

// For its form on the computer. env: the names of the variables set; a value never leaves core.
export const AcpAgentConfig = AcpAgent.extend({ command: z.string(), args: z.array(z.string()), env: z.array(z.string()) })
export type AcpAgentConfig = z.infer<typeof AcpAgentConfig>

export const MAX_ACP_AGENT_ARGS = 100
export const MAX_ACP_AGENT_ENV = 100
const withoutNul = (value: string) => !value.includes('\0')
const NO_NUL = { message: 'must not contain a NUL character' }

// value left out keeps the one saved; a saved variable left out of the list is cleared.
export const AcpAgentEnvInput = z.object({
  name: z.string().max(200).regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
  value: z.string().max(32_768).refine(withoutNul, NO_NUL).optional()
})
export type AcpAgentEnvInput = z.infer<typeof AcpAgentEnvInput>

const AcpAgentCommand = z.object({
  // One program and never a shell line: a bare name or an absolute path (acpCommandProblem).
  command: z.string().trim().min(1).max(4096).refine(withoutNul, NO_NUL),
  args: z.array(z.string().max(8192).refine(withoutNul, NO_NUL)).max(MAX_ACP_AGENT_ARGS),
  env: z.array(AcpAgentEnvInput).max(MAX_ACP_AGENT_ENV)
})

export const AcpAgentInput = AcpAgentCommand.extend({
  // Left out, a new one.
  id: AcpAgentId.optional(),
  name: z.string().trim().min(1).max(60).refine(withoutNul, NO_NUL),
  // A PNG data URL; null takes it off, left out keeps it. Core says what is wrong with one it refuses.
  icon: z.string().max(200_000).nullable().optional(),
  messageOnly: z.boolean()
})
export type AcpAgentInput = z.infer<typeof AcpAgentInput>

// id: the saved one whose values stand in for those left out.
export const AcpAgentTestInput = AcpAgentCommand.extend({ id: AcpAgentId.optional() })
export type AcpAgentTestInput = z.infer<typeof AcpAgentTestInput>

// not-found: no such command · exited: it ended before answering · timeout: it said nothing in time
// not-acp: what it said is not ACP · failed: it refused initialize, or could not be started
export const AcpAgentTest = z.discriminatedUnion('ok', [
  // name and version as it gives them; canResume: its sessions can be gone on with after a restart.
  z.object({ ok: z.literal(true), name: z.string().nullable(), version: z.string().nullable(), canResume: z.boolean(), images: z.boolean() }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['not-found', 'exited', 'timeout', 'not-acp', 'failed']).catch('failed'),
    // Null where a signal ended it.
    exitCode: z.number().int().nullable().optional(),
    // The end of what it printed, the variables' values taken out.
    detail: z.string().nullable()
  })
])
export type AcpAgentTest = z.infer<typeof AcpAgentTest>

// Why a command cannot be one: 'relative' for a path that depends on a folder, as each conversation
// starts in another. windows: whether core runs there, whatever the client runs on.
export function acpCommandProblem(command: string, windows: boolean): 'relative' | null {
  if (command === '.' || command === '..' || command.startsWith('~')) return 'relative'
  const absolute = windows ? /^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/.test(command) : command.startsWith('/')
  return !absolute && (windows ? /[\\/:]/ : /[\\/]/).test(command) ? 'relative' : null
}
