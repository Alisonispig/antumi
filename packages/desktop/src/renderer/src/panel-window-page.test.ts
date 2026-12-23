import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useWindow } from './window-store'
import { panelContext } from './panel-window-context'
import { dockGitWithNavigation, dockThisPanel, hideThisPanel, startPanelWindowPage } from './panel-window-page'
import { TEST_HOST, testCore } from './test-host'

let receive: (command: unknown) => void
const dock = vi.fn()
const hide = vi.fn()

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  vi.stubGlobal('location', { hash: '#panel-git' })
  vi.stubGlobal('document', { documentElement: { dataset: {} } })
  vi.stubGlobal('window', { antumi: {
    onPanelCommand: (listener: (command: unknown) => void) => { receive = listener; return () => {} },
    dockPanelWindow: dock,
    hidePanelWindow: hide
  } })
  dock.mockClear()
  hide.mockClear()
  startPanelWindowPage(Promise.resolve(TEST_HOST))
})

afterEach(() => vi.unstubAllGlobals())

it('opens an exact Git checkout and retains it across main-window context updates', async () => {
  const location = { project: '/project', workspace: '/project/feature' }
  receive({ type: 'show-git', location })
  receive({ type: 'context', ...panelContext(useWindow.getState()), selectedConversationId: 'another' })
  await Promise.resolve()
  expect(useWindow.getState()).toMatchObject({ gitLocation: { host: TEST_HOST, ...location }, selectedConversationId: 'another' })
})

it('returns the selected checkout when docking or closing the Git window', () => {
  const gitLocation = { project: '/project', workspace: '/project/feature' }
  useWindow.setState({ gitLocation: { host: TEST_HOST, ...gitLocation } })
  dockThisPanel(TEST_HOST)
  expect(dock).toHaveBeenCalledWith(expect.objectContaining({ docked: 'git', gitLocation, files: null }))
  hideThisPanel(TEST_HOST)
  expect(hide).toHaveBeenCalledWith(expect.objectContaining({ gitLocation, files: null }))
})

it('hands a Git action back together with its checkout', () => {
  const gitLocation = { project: '/project', workspace: '/project/feature' }
  useWindow.setState({ gitLocation: { host: TEST_HOST, ...gitLocation } })
  dockGitWithNavigation(TEST_HOST, { type: 'terminal', id: 'terminal' })
  expect(dock).toHaveBeenCalledWith(expect.objectContaining({ docked: 'git', gitLocation, gitNavigation: { type: 'terminal', id: 'terminal' } }))
})
