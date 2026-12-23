import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// What main answers, each once the test lets it.
function stubMain(where: unknown, location?: unknown) {
  let up = () => {}
  let decided = () => {}
  const access = new Promise((resolve) => { up = () => resolve({ where, filesHere: where === null }) })
  const endpoint = new Promise((resolve) => { decided = () => resolve(null) })
  const backendLocation = vi.fn(async () => location)
  vi.stubGlobal('window', { antumi: { backendAccess: () => access, getCoreEndpoint: () => endpoint, ...(location ? { backendLocation } : {}) } })
  return { up, decided, backendLocation }
}
const location = (chosen: unknown, running: string) => ({ wsl: false, ssh: true, chosen, running, distros: [], problem: null })
const server = { kind: 'ssh', host: 'dev@box' }

async function start() {
  const { startWindowHost } = await import('./window-host')
  const { hostKeys } = await import('./hosts')
  const answered = vi.fn()
  void startWindowHost().then(answered)
  await settle()
  return { hostKeys, answered }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => { vi.resetModules() })
afterEach(() => { vi.unstubAllGlobals() })

it('has a host to draw at once, and takes its name from where the backend is', async () => {
  const main = stubMain(server)
  const { hostKeys, answered } = await start()
  expect(hostKeys()).toEqual(['local'])
  expect(answered).not.toHaveBeenCalled()
  main.up()
  await settle()
  expect(hostKeys()).toEqual(['ssh:dev@box'])
  expect(answered).toHaveBeenCalledExactlyOnceWith('ssh:dev@box')
})

it.each([
  ['on this machine', location({ kind: 'local' }, 'local'), 'local'],
  ['on a server', location(server, 'ssh'), 'ssh:dev@box'],
  ['here, a server not having started', location(server, 'local'), 'local']
])('does not wait for a backend %s to be up once main knows its place', async (_where, state, key) => {
  const main = stubMain(null, state)
  const { answered } = await start()
  expect(main.backendLocation).not.toHaveBeenCalled()
  main.decided()
  await settle()
  expect(answered).toHaveBeenCalledExactlyOnceWith(key)
})

it('asks for no location, which lists the distros, when the backend is up already', async () => {
  const main = stubMain({ kind: 'wsl', distro: 'Ubuntu' }, location({ kind: 'wsl', distro: 'Ubuntu' }, 'wsl'))
  main.up()
  const { answered } = await start()
  expect(answered).toHaveBeenCalledExactlyOnceWith('wsl:Ubuntu')
  main.decided()
  await settle()
  expect(main.backendLocation).not.toHaveBeenCalled()
})

it('is this machine where there is no main to ask, as in a browser', async () => {
  vi.stubGlobal('window', {})
  const { answered } = await start()
  expect(answered).toHaveBeenCalledExactlyOnceWith('local')
})
