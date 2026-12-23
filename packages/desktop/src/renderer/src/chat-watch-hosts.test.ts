import { container } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import { useChat } from './chat-state'
import { useHeldChat } from './chat-watch'
import { coreOf, removeHost } from './hosts'
import { BOX, connected, fakeCore, HERE, outOfReach, uuid } from './test-two-hosts'

const id = uuid(1)
function Shown() {
  useHeldChat(BOX, id)
  return null
}
const settled = () => act(async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve() })
const core = () => fakeCore({ 'conversations.watchChat': () => ({ items: [], before: null, pending: [], queued: [] }) })

afterEach(() => {
  removeHost(HERE)
  removeHost(BOX)
})

it.each([[true, true], [false, false]])('keeps a chat of a computer out of reach beside another (%s): %s', async (beside, kept) => {
  const first = core()
  if (beside) connected(HERE)
  connected(BOX, { rpc: first.rpc })
  const root = createRoot(container().element)
  act(() => root.render(createElement(Shown)))
  await settled()
  expect(useChat.getState()[id]).toBeDefined()
  act(() => outOfReach(BOX))
  expect(useChat.getState()[id] !== undefined).toBe(kept)

  // Back, it is read anew from the core there is now.
  const again = core()
  act(() => coreOf(BOX).setState({ rpc: again.rpc, connection: 'connected' }))
  await settled()
  expect(again.methods()).toContain('conversations.watchChat')
  expect(useChat.getState()[id]).toBeDefined()
  act(() => root.unmount())
  expect(useChat.getState()[id]).toBeUndefined()
})
