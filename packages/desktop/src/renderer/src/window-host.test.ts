import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const place = (key: string) => key === 'local' ? { kind: 'local' } : { kind: 'ssh', host: key.slice(4) }
const host = (key: string, state: 'starting' | 'up') => ({
  key, location: place(key), name: null, state, problem: null,
  access: state === 'up' ? { where: key === 'local' ? null : place(key), filesHere: key === 'local' } : null
})
const SERVER = 'ssh:dev@box'

// Main's answer once the test lets it, and what it pushes.
function stubMain(...answer: unknown[]) {
  let settle = () => {}
  const hosts = new Promise((resolve) => { settle = () => resolve(answer) })
  const listeners = new Set<(hosts: unknown) => void>()
  vi.stubGlobal('window', { antumi: { hosts: () => hosts, onHostsChanged: (listener: (hosts: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener) } } })
  return { settle, push: (...changed: unknown[]) => listeners.forEach((listener) => listener(changed)) }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

async function start() {
  const { startWindowHosts, WindowHostScope } = await import('./window-host')
  const { hostKeys } = await import('./hosts')
  const { useHostKey } = await import('./host-scope')
  const { useWindow } = await import('./window-store')
  const { filesHere } = await import('./desktop-bridge')
  const stop = vi.fn()
  const started = vi.fn((key: string) => () => stop(key))
  const first = vi.fn()
  void startWindowHosts(started).then(first)
  await settled()
  const Shown = () => useHostKey()
  const drawn = () => renderToStaticMarkup(createElement(WindowHostScope, null, createElement(Shown)))
  return { hostKeys, useWindow, filesHere, started, stop, first, drawn }
}

beforeEach(() => { vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals() })

it('starts on the host main tells of, and draws nothing under another name before', async () => {
  const main = stubMain(host('local', 'up'))
  const { hostKeys, started, first, drawn } = await start()
  expect(hostKeys()).toEqual([])
  expect(drawn()).toBe('')
  main.settle()
  await settled()
  expect(hostKeys()).toEqual(['local'])
  expect(drawn()).toBe('local')
  expect(started).toHaveBeenCalledExactlyOnceWith('local')
  expect(first).toHaveBeenCalledExactlyOnceWith('local')
})

it('draws a server that is starting, and connects once it is up', async () => {
  const main = stubMain(host(SERVER, 'starting'))
  main.settle()
  const { hostKeys, filesHere, started, stop, first, drawn } = await start()
  expect(drawn()).toBe(SERVER)
  expect(started).not.toHaveBeenCalled()
  main.push(host(SERVER, 'up'))
  await settled()
  expect(hostKeys()).toEqual([SERVER])
  expect(filesHere(SERVER)).toBe(false)
  // Told again, as when it is given a name: it is not started over.
  main.push({ ...host(SERVER, 'up'), name: '生产机' })
  expect(started).toHaveBeenCalledExactlyOnceWith(SERVER)
  expect(stop).not.toHaveBeenCalled()
  expect(first).toHaveBeenCalledExactlyOnceWith(SERVER)
})

it('goes to this machine when main gave up on the server, with the pages opened meanwhile', async () => {
  const main = stubMain(host(SERVER, 'starting'))
  main.settle()
  const { hostKeys, useWindow, started, drawn } = await start()
  useWindow.setState({ conversationDraft: true, conversationDraftHost: SERVER })
  main.push(host('local', 'up'))
  expect(hostKeys()).toEqual(['local'])
  expect(drawn()).toBe('local')
  expect(useWindow.getState().conversationDraftHost).toBe('local')
  expect(started).toHaveBeenCalledExactlyOnceWith('local')
})

it('takes a change over an answer that was already on its way', async () => {
  const main = stubMain(host(SERVER, 'starting'))
  const { hostKeys, started } = await start()
  main.push(host('local', 'up'))
  main.settle()
  await settled()
  expect(hostKeys()).toEqual(['local'])
  expect(started).toHaveBeenCalledExactlyOnceWith('local')
})

it('starts each of several, and ends the connection of one that leaves', async () => {
  const main = stubMain(host('local', 'up'), host(SERVER, 'up'))
  main.settle()
  const { hostKeys, started, stop } = await start()
  expect(started.mock.calls).toEqual([['local'], [SERVER]])
  main.push(host('local', 'up'))
  expect(stop).toHaveBeenCalledExactlyOnceWith(SERVER)
  expect(hostKeys()).toEqual(['local'])
})

it('is this machine where there is no main to ask, as in a browser', async () => {
  vi.stubGlobal('window', {})
  const { hostKeys, first } = await start()
  expect(hostKeys()).toEqual(['local'])
  expect(first).toHaveBeenCalledExactlyOnceWith('local')
})
