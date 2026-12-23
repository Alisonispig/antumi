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

it('shows what the last connection said until the new one has answered', async () => {
  const page = (text: string) => ({ items: [{ id: 'a', stageId: uuid(9), at: 1, revision: 1, kind: 'assistant', text, streaming: false }], before: null, pending: [], queued: [] })
  const seen: string[] = []
  function Chat() {
    useHeldChat(BOX, id)
    seen.push(useChat((s) => s[id]?.items.map((item) => item.kind === 'assistant' ? item.text : '').join() ?? 'nothing'))
    return null
  }
  connected(HERE)
  connected(BOX, { rpc: fakeCore({ 'conversations.watchChat': () => page('before') }).rpc })
  const root = createRoot(container().element)
  act(() => root.render(createElement(Chat)))
  await settled()
  act(() => outOfReach(BOX))
  act(() => coreOf(BOX).setState({ rpc: fakeCore({ 'conversations.watchChat': () => page('after') }).rpc, connection: 'connected' }))
  expect(useChat.getState()[id]).toBeDefined()
  await settled()
  expect([...new Set(seen)]).toEqual(['nothing', 'before', 'after'])
  expect(seen.lastIndexOf('nothing')).toBeLessThan(seen.indexOf('before'))
  act(() => root.unmount())
  expect(useChat.getState()[id]).toBeUndefined()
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
