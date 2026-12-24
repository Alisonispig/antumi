import type { ChatReference } from '@antumi/protocol'
import type { MemoryMessageKind, PluginMemory } from './plugin-memory'
import { withPromptAddition, type PluginPromptContext, type PromptAddition } from './plugin-prompt-context'

type Asked = Promise<PromptAddition | null> | null | undefined

// Where a service that hands work to agents has the memory store asked (MessageAdditions.instructed).
export type InstructionMemory = Pick<MessageAdditions, 'instructed'>

// A message with what was found for it, asked for beforehand; as it is when there is nothing.
export async function withAsked(asked: Promise<PromptAddition | null> | null | undefined, text: string, references?: ChatReference[]): Promise<{ text: string; references?: ChatReference[] }> {
  const addition = asked ? await asked : null
  return addition ? withPromptAddition(text, references, addition) : references ? { text, references } : { text }
}

// What goes after a message a person sends: the context plugins add, then what the memory store
// remembers. The two are asked together, so the send waits for the slower one rather than for both.
export class MessageAdditions {
  // The latest message of each conversation still waiting for its additions.
  private readonly pending = new Map<string, Promise<PromptAddition | null>>()

  constructor(private readonly context?: Pick<PluginPromptContext, 'prepare'>, private readonly memory?: Pick<PluginMemory, 'recall'>) {}

  // Null when the message can go at once.
  prepare(id: string, text: string, ref?: string, references?: readonly ChatReference[]): Promise<PromptAddition | null> | null {
    return this.inOrder(id, both(this.context?.prepare(id, text, ref, references), this.memory?.recall(id, text, ref, references)))
  }

  // The same with what the memory store remembers alone.
  remembered(id: string, text: string, ref?: string, references?: readonly ChatReference[]): Promise<PromptAddition | null> | null {
    return this.inOrder(id, this.memory?.recall(id, text, ref, references))
  }

  // What the store remembers that bears on work handed to an agent. text: the instruction alone,
  // without what Antumi says around it. ref: the message's, so one sent again is not asked about twice.
  // Asked before the agent starts, the two waits are one.
  instructed(id: string, text: string, ref?: string, kind: Exclude<MemoryMessageKind, 'own'> = 'instruction'): Promise<PromptAddition | null> | null {
    return this.inOrder(id, this.memory?.recall(id, text, ref, undefined, kind))
  }

  // Messages go in the order they were sent, however fast each one's answers come. An earlier one
  // was asked about first, so waiting for it takes no longer than the bound on asking.
  private inOrder(id: string, asked: Asked): Promise<PromptAddition | null> | null {
    const earlier = this.pending.size === 0 ? undefined : this.pending.get(id)
    if (!asked && !earlier) return null
    const ready = Promise.all([asked ?? null, earlier]).then(([addition]) => addition)
      .finally(() => { if (this.pending.get(id) === ready) this.pending.delete(id) })
    this.pending.set(id, ready)
    return ready
  }
}

function both(first: Asked, second: Asked): Asked {
  if (!first || !second) return first || second
  return Promise.all([first, second]).then(([one, two]) => one && two ? withPromptAddition(one.text, one.references, two) : one ?? two)
}
