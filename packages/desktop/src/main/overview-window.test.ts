import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { OverviewWindow } from './overview-window'

class Contents extends EventEmitter {
  isDestroyed = () => false
  send = vi.fn<(channel: string, payload?: unknown) => void>()
}

class Window extends EventEmitter {
  destroyed = false
  minimized = false
  focused = false
  webContents = new Contents()
  isDestroyed = () => this.destroyed
  isMinimized = () => this.minimized
  isFocused = () => this.focused
  restore = vi.fn()
  show = vi.fn()
  focus = vi.fn()
  close(): void { this.destroyed = true; this.emit('closed') }
}

function overview() {
  const made: Window[] = []
  const gone = vi.fn()
  const create = vi.fn(() => {
    const window = new Window()
    made.push(window)
    return window
  })
  return { made, gone, create, overview: new OverviewWindow(create, gone) }
}

it('brings the window there is forward, and makes another only once that one is closed', () => {
  const { made, create, gone, overview: page } = overview()
  page.open()
  made[0]!.minimized = true
  page.open()
  expect(create).toHaveBeenCalledTimes(1)
  expect(made[0]!.restore).toHaveBeenCalled()
  expect(made[0]!.focus).toHaveBeenCalled()
  made[0]!.close()
  expect(gone).toHaveBeenCalledTimes(1)
  page.open()
  expect(create).toHaveBeenCalledTimes(2)
})

it('owns its own page and no other, and none once it is closed', () => {
  const { made, overview: page } = overview()
  expect(page.owns(undefined)).toBe(false)
  page.open()
  expect(page.owns(made[0]!.webContents)).toBe(true)
  expect(page.owns(new Contents())).toBe(false)
  made[0]!.close()
  expect(page.owns(made[0]!.webContents)).toBe(false)
  expect(page.isFocused()).toBe(false)
})

it('tells the page what is unread once it has loaded, again on a reload, and that no window says so', () => {
  const { made, overview: page } = overview()
  page.setUnseen(['a'])
  page.open()
  const { send } = made[0]!.webContents
  page.setUnseen(['a', 'b'])
  expect(send).not.toHaveBeenCalled()
  made[0]!.webContents.emit('did-finish-load')
  made[0]!.webContents.emit('did-finish-load')
  page.setUnseen(null)
  expect(send.mock.calls).toEqual([['antumi:overview-unseen', ['a', 'b']], ['antumi:overview-unseen', ['a', 'b']], ['antumi:overview-unseen', null]])
})

it('says its page is gone when it crashed, and tells it nothing until it is back', () => {
  const { made, gone, overview: page } = overview()
  page.open()
  made[0]!.webContents.emit('did-finish-load')
  made[0]!.webContents.emit('render-process-gone')
  expect(gone).toHaveBeenCalledTimes(1)
  made[0]!.webContents.send.mockClear()
  page.setUnseen(['a'])
  expect(made[0]!.webContents.send).not.toHaveBeenCalled()
})
