import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConversationList } from './components/ConversationList'
import { useHostPreferences } from './host-preferences'
import { coreOf, removeHost } from './hosts'
import { setLocale } from './i18n'
import { setPreference, usePreferences } from './preferences'
import { BOX, byId, chat, connected, fakeCore, HERE, outOfReach, SILENT, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

// Two computers in one list. What is drawn anew is counted at each row's own mark.
const drawn = vi.hoisted((): string[] => [])
vi.mock('./components/ConversationStatus', async (original) => ({
  ...await original<typeof import('./components/ConversationStatus')>(),
  ConversationMark: ({ conversation }: { conversation: { title: string } }) => { drawn.push(conversation.title); return null }
}))

let root: Root
let list: FakeElement
const draw = () => act(() => root.render(createElement(ConversationList)))
const withClass = (name: string) => elements(list, (each) => (each.getAttribute('class') ?? '').split(' ').includes(name))
const titles = () => withClass('task-row-title').map((each) => each.textContent)
const headings = () => withClass('conversation-group-fold').map((each) => each.textContent)
const marks = () => withClass('host-mark').map((each) => each.textContent)

beforeEach(() => {
  setLocale('en')
  connected(HERE, { conversations: byId(chat(1, 'Here old'), chat(5, 'Here new')) })
  connected(BOX, { conversations: byId(chat(3, 'Box middle'), chat(7, 'Box newest', { projectPaths: ['/code/other'] })) })
  usePreferences.setState({ ...usePreferences.getInitialState(), conversationKinds: 'all', conversationGroup: 'none', conversationSort: 'recent' }, true)
  useWindow.setState({ ...useWindow.getInitialState(), section: 'conversations' }, true)
  const made = container()
  list = made.node
  root = createRoot(made.element)
  drawn.length = 0
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  removeHost(BOX)
})

describe('the conversation list of two computers', () => {
  it('puts both in one order, each row saying which it is on', () => {
    draw()
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(marks()).toEqual(['box', 'This computer', 'box', 'This computer'])
  })

  it('says nothing of computers while there is one', () => {
    act(() => removeHost(BOX))
    draw()
    expect(titles()).toEqual(['Here new', 'Here old'])
    expect(marks()).toEqual([])
  })

  it('leaves the rows of one computer as they are while the other changes', () => {
    draw()
    drawn.length = 0
    act(() => coreOf(BOX).setState((s) => ({ conversations: { ...s.conversations, [uuid(3)]: chat(3, 'Box middle', { updatedAt: 9 }) } })))
    expect(titles()).toEqual(['Box middle', 'Box newest', 'Here new', 'Here old'])
    expect(drawn).toEqual(['Box middle'])
  })

  it('keeps a project of the same path on each apart, folded and ordered by itself', () => {
    act(() => setPreference('conversationGroup', 'project'))
    draw()
    expect(headings()).toEqual(['APappThis computer2', 'APappbox1', 'OTotherbox1'])
    const second = withClass('conversation-group-fold')[1]
    if (!second) throw new Error('no second group')
    act(() => handler(second, 'onClick')({}))
    expect(titles()).toEqual(['Here new', 'Here old', 'Box newest'])
    expect(useHostPreferences.of(BOX).getState().foldedConversationGroups).toEqual(['project:project:/code/app'])
    expect(useHostPreferences.of(HERE).getState().foldedConversationGroups).toEqual([])
  })

  it('groups by computer, and keeps to one', () => {
    act(() => setPreference('conversationGroup', 'host'))
    draw()
    expect(headings()).toEqual(['This computer2', 'box2'])
    act(() => { setPreference('conversationGroup', 'none'); setPreference('conversationHost', BOX) })
    expect(titles()).toEqual(['Box newest', 'Box middle'])
    // The one it is kept to is gone: what there is shows.
    act(() => removeHost(BOX))
    expect(titles()).toEqual(['Here new', 'Here old'])
  })

  it('holds the pinned and the archived of both in one group each', () => {
    act(() => {
      coreOf(HERE).setState({ conversations: byId(chat(1, 'Here pinned', { pinnedAt: 1 }), chat(2, 'Here archived', { archivedAt: 2 })) })
      coreOf(BOX).setState({ conversations: byId(chat(3, 'Box pinned', { pinnedAt: 1 }), chat(4, 'Box archived', { archivedAt: 2 })) })
      setPreference('showArchivedConversations', true)
    })
    draw()
    expect(headings()).toEqual(['Pinned2', 'Archived2'])
    expect(titles()).toEqual(['Box pinned', 'Here pinned', 'Box archived', 'Here archived'])
  })

  it('keeps the rows of a computer out of reach, dimmed, until it is back', () => {
    draw()
    act(() => outOfReach(BOX))
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(withClass('conversation-row').map((each) => each.getAttribute('data-interrupted'))).toEqual(['true', null, 'true', null])
    expect(marks()).toEqual(['boxConnection lost', 'This computer', 'boxConnection lost', 'This computer'])
    act(() => connected(BOX))
    expect(withClass('conversation-row').map((each) => each.getAttribute('data-interrupted'))).toEqual([null, null, null, null])
    act(() => removeHost(BOX))
    expect(titles()).toEqual(['Here new', 'Here old'])
  })
})

describe('a search over two computers', () => {
  const search = (text: string) => {
    const toggle = withClass('sidebar-search-toggle')[0]
    if (!toggle) throw new Error('no search')
    act(() => handler(toggle, 'onClick')({}))
    const input = elements(list, (each) => each.nodeName === 'INPUT')[0]
    if (!input) throw new Error('no box')
    act(() => handler(input, 'onChange')({ target: { value: text } }))
  }

  it('shows what one answers while the other keeps silent, and says nothing was found only once that one had its time', async () => {
    vi.useFakeTimers()
    try {
      const box = fakeCore({ 'conversations.search': (params) => JSON.stringify(params).includes('needle') ? [{ conversationId: uuid(3), snippet: 'the needle' }] : [] })
      const here = fakeCore({ 'conversations.search': () => SILENT })
      act(() => { coreOf(BOX).setState({ rpc: box.rpc }); coreOf(HERE).setState({ rpc: here.rpc }) })
      draw()
      search('needle')
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(titles()).toEqual(['Box middle'])
      expect(here.params('conversations.search')).toHaveLength(1)
      const input = elements(list, (each) => each.nodeName === 'INPUT')[0]
      if (!input) throw new Error('no box')
      act(() => handler(input, 'onChange')({ target: { value: 'nothing' } }))
      await act(() => vi.advanceTimersByTimeAsync(300))
      expect(withClass('task-list-empty')).toHaveLength(0)
      await act(() => vi.advanceTimersByTimeAsync(6000))
      expect(withClass('task-list-empty')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
