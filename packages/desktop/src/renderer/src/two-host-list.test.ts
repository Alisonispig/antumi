import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConversationList } from './components/ConversationList'
import { useHostPreferences } from './host-preferences'
import { coreOf, removeHost } from './hosts'
import { setLocale } from './i18n'
import { setPreference, usePreferences } from './preferences'
import { useProjectKeys } from './project-keys'
import { renameProject } from './project-names'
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
  it('puts both in one order, the rows of the other saying so', () => {
    draw()
    expect(titles()).toEqual(['Box newest', 'Here new', 'Box middle', 'Here old'])
    expect(marks()).toEqual(['box', 'box'])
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
    expect(headings()).toEqual(['APapp2', 'APappbox1', 'OTotherbox1'])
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
    act(() => { setPreference('conversationGroup', 'none'); setPreference('conversationHiddenHosts', [HERE]) })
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
    expect(marks()).toEqual(['boxConnection lost', 'boxConnection lost'])
    act(() => connected(BOX))
    expect(withClass('conversation-row').map((each) => each.getAttribute('data-interrupted'))).toEqual([null, null, null, null])
    act(() => removeHost(BOX))
    expect(titles()).toEqual(['Here new', 'Here old'])
  })
})

describe('one repository on two computers', () => {
  const KEY = 'github.com/acme/app'
  const sameRepository = () => act(() => {
    useProjectKeys.of(HERE).setState({ '/code/app': KEY })
    useProjectKeys.of(BOX).setState({ '/srv/app': KEY, '/code/other': null })
  })
  const heading = (at: number) => {
    const found = withClass('conversation-group-fold')[at]
    if (!found) throw new Error('no such group')
    return found
  }
  const headingMark = () => withClass('host-mark').flatMap((each) => each.getAttribute('aria-label') ?? [])

  beforeEach(() => {
    act(() => {
      setPreference('conversationGroup', 'project')
      coreOf(BOX).setState({ conversations: byId(chat(3, 'Box middle', { projectPaths: ['/srv/app'] }), chat(7, 'Box newest', { projectPaths: ['/code/other'] })) })
    })
  })

  it('is one group of the rows of both in the order of the list, saying which computers it is on', () => {
    draw()
    expect(headings()).toEqual(['APapp2', 'APappbox1', 'OTotherbox1'])
    sameRepository()
    expect(headings()).toEqual(['APapp3', 'OTotherbox1'])
    expect(titles()).toEqual(['Here new', 'Box middle', 'Here old', 'Box newest'])
    expect(headingMark()).toEqual(['This computer, box'])
    // Under it only the other computer's row says where it is; under one computer's project none does.
    expect(marks()).toEqual(['', 'box', 'box'])
  })

  it('keeps a worktree of it on this computer a group of its own', () => {
    act(() => coreOf(HERE).setState({ conversations: byId(chat(1, 'Here old'), chat(5, 'In a worktree', { projectPaths: ['/wt/fix'] })) }))
    act(() => {
      useProjectKeys.of(HERE).setState({ '/code/app': KEY, '/wt/fix': { worktreeOf: KEY } })
      useProjectKeys.of(BOX).setState({ '/srv/app': KEY })
    })
    draw()
    expect(headings()).toEqual(['APapp2', 'FIfix1', 'OTotherbox1'])
    expect(headingMark()).toEqual(['This computer, box'])
  })

  it('folds on this computer, and goes by the first name given on either', () => {
    sameRepository()
    draw()
    act(() => handler(heading(0), 'onClick')({}))
    expect(titles()).toEqual(['Box newest'])
    expect(useHostPreferences.of(HERE).getState().foldedConversationGroups).toEqual(['project:project:/code/app'])
    expect(useHostPreferences.of(BOX).getState().foldedConversationGroups).toEqual([])
    act(() => renameProject(BOX, '/srv/app', 'Storefront'))
    expect(headings()[1]).toMatch(/^APStorefront3/)
    act(() => renameProject(HERE, '/code/app', 'App'))
    expect(headings()[0]).toMatch(/^APApp3/)
  })

  it('keeps each computer\'s rows in the order set by hand there', () => {
    sameRepository()
    act(() => {
      setPreference('conversationSort', 'manual')
      useHostPreferences.of(HERE).setState({ conversationSidebarOrder: { projects: [], rows: { 'project:/code/app': [uuid(1), uuid(5)] }, children: {} } })
    })
    draw()
    expect(titles()).toEqual(['Here old', 'Here new', 'Box middle', 'Box newest'])
  })

  it('is an ordinary project again once the other computer is gone', () => {
    sameRepository()
    draw()
    act(() => removeHost(BOX))
    expect(headings()).toEqual(['APapp2'])
    expect(marks()).toEqual([])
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
