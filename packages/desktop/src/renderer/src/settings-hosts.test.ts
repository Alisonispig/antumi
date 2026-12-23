import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { SettingsPage } from './components/SettingsPage'
import { openHostSettings } from './front-host'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { BOX, connected, fakeCore, HERE, outOfReach } from './test-two-hosts'
import { renderToStaticMarkup } from './test-host'
import { useWindow } from './window-store'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  // As the desktop app gives them: a pet, a microphone, notifications, places to connect to.
  const bridge = new Proxy({ platform: 'darwin', web: undefined }, { get: (known, name) => name in known ? Reflect.get(known, name) : async () => null })
  vi.stubGlobal('window', { antumi: bridge, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const draw = (host = HERE) => renderToStaticMarkup(createElement(HostScope, { host }, createElement(SettingsPage)))
const navigation = (page: string) => page.split('<main')[0] ?? ''
const main = (page: string) => page.split('<main')[1] ?? ''
const titles = (part: string) => [...part.matchAll(/class="settings-nav-item"[^>]*><svg.*?<\/svg>([^<]*)/gs)].map((match) => match[1]?.replace('&amp;', '&'))

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  connected(HERE, { rpc: fakeCore({}, ['webhook-notices', 'attachment-sweep']).rpc })
  connected(BOX, { rpc: fakeCore({}, ['webhook-notices', 'agent-accounts']).rpc })
  tellHosts(told(HERE), told(BOX))
})
afterEach(() => {
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

// Every section there is, by whose its values are. A new one fails here until it is in a list: it is
// this computer's only where nothing of it is read from a core or kept by one.
const THIS_COMPUTERS = ['Appearance', 'Pet', 'Notifications', 'Keyboard shortcuts', 'General', 'Runtime location', 'Voice input', 'Updates', 'Support & feedback']
const EACH_COMPUTERS = [
  'Quota', 'Danmaku', 'External agents', 'Accounts', 'Model providers', 'Run & permissions', 'Chats', 'Project', 'Plugins', 'Task sources', 'Knowledge base',
  'Browser', 'Phone', 'Web access', 'Webhook', 'Skills', 'MCP', 'Transfer settings', 'Storage', 'Backend and Git', 'Debug'
]

it('tells this computer\'s settings from each computer\'s own', () => {
  // One out of reach is shown with every section there is.
  outOfReach(BOX)
  tellHosts(told(HERE), told(BOX, 'interrupted'))
  const [computers, hosts] = navigation(draw(BOX)).split('class="settings-place"')
  expect(titles(computers ?? '').toSorted()).toEqual(THIS_COMPUTERS.toSorted())
  expect(titles(hosts ?? '').toSorted()).toEqual(EACH_COMPUTERS.toSorted())
})

it('names the computer whose settings show, above them', () => {
  const page = navigation(draw(BOX))
  expect(page).toContain('aria-label="Computer: box · Connected"')
  expect(page.indexOf('Computer: box')).toBeGreaterThan(page.indexOf('Keyboard shortcuts'))
  expect(page.indexOf('Computer: box')).toBeLessThan(page.indexOf('External agents'))
})

it('says beside the title whose a section is, this computer\'s too, and nothing where it is no core\'s', () => {
  const marked = (host: typeof HERE, settingsSection: string) => {
    useWindow.setState({ settingsSection })
    return main(draw(host))
  }
  const box = marked(BOX, 'accounts')
  expect(box).toContain('aria-labelledby="settings-accounts settings-host"')
  expect(box).toMatch(/<h2[^>]*>Accounts<\/h2><span id="settings-host" class="configuration-mark">.*?Computer.*?box/)
  expect(marked(HERE, 'usage')).toMatch(/<h2[^>]*>Quota<\/h2><span id="settings-host" class="configuration-mark">/)
  expect(marked(BOX, 'general')).not.toContain('configuration-mark')
  // What a section says of itself is of the same computer.
  expect(marked(BOX, 'git')).toContain('The connection to the backend on box')
  expect(marked(HERE, 'git')).toContain('this computer’s backend')
  tellHosts(told(HERE), told(BOX, 'off', { on: false }))
  const alone = marked(HERE, 'usage')
  expect(alone).not.toContain('configuration-mark')
  expect(alone).not.toContain('settings-host')
})

it('shows no choice, and one list, on one computer', () => {
  tellHosts(told(HERE), told(BOX, 'off', { on: false }))
  const page = navigation(draw())
  expect(page).not.toContain('settings-place')
  expect(page).not.toContain('aria-haspopup')
})

it('says how a computer out of reach stands in place of its settings, and leads to its row', () => {
  outOfReach(BOX)
  tellHosts(told(HERE), told(BOX, 'interrupted'))
  useWindow.setState({ settingsSection: 'accounts' })
  const page = main(draw(BOX))
  expect(page).toContain('box can’t be reached')
  expect(page).toContain('Connection lost')
  expect(page).toContain('>Details</button>')
  // This computer's own are there whichever it is.
  useWindow.setState({ settingsSection: 'general' })
  expect(main(draw(BOX))).not.toContain('can’t be reached')
})

it('shows a computer that has no such section its first one, never this computer\'s', () => {
  useWindow.setState({ settingsSection: 'accounts' })
  expect(main(draw(BOX))).toMatch(/<h2[^>]*>Accounts</)
  expect(main(draw(HERE))).toMatch(/<h2[^>]*>Quota</)
})

it.each([['webhooks', 'Webhook'], ['danmaku', 'Danmaku'], ['storage', 'Storage'], ['git', 'Backend and Git'], ['window-tray', 'General']])('opens a link to %s on its own page', (section, title) => {
  openHostSettings(HERE, section)
  expect(main(draw())).toMatch(new RegExp(`<h2[^>]*>${title}<`))
})

it('says on which computer an account\'s sign-in file cannot be read', () => {
  useWindow.setState({ settingsSection: 'accounts' })
  const page = (host: typeof HERE) => {
    connected(host, {
      rpc: fakeCore({}, ['agent-accounts']).rpc,
      environment: { checks: [{ tool: 'codex', status: 'ok', path: '/bin/codex', version: null, signedIn: null }], searchPath: [], checkedAt: 0 },
      accounts: { accounts: [{ id: 'work', agent: 'codex', label: null, email: null, plan: null, signedIn: false, signInUnreadable: true, createdAt: 0 }], active: {}, autoSwitch: false }
    })
    return main(draw(host))
  }
  expect(page(HERE)).toContain('File encryption software on this computer may be blocking it')
  expect(page(BOX)).toContain('File encryption software on box may be blocking it')
})
