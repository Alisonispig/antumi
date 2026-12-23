import { afterEach, beforeEach, expect, it } from 'vitest'
import { providerOptions } from './components/ProviderPicker'
import { hostPlace } from './host-place'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { BOX, connected, HERE } from './test-two-hosts'

const ownAccount = (host: typeof HERE) => providerOptions('claude', [], null, hostPlace(host))[0]?.label

beforeEach(() => {
  for (const host of [HERE, BOX]) connected(host)
  tellHosts(told(HERE), told(BOX))
})
afterEach(() => {
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
  setLocale('en')
})

it('names the computer an agent\'s own configuration is on, where that is another', () => {
  for (const [locale, here, there] of [['en', 'Local configuration', 'box’s configuration'], ['zh-CN', '本机配置', 'box 上的配置']] as const) {
    setLocale(locale)
    expect(ownAccount(HERE)).toBe(here)
    expect(ownAccount(BOX)).toBe(there)
  }
})

it('says it as before in a window on that computer alone', () => {
  setLocale('en')
  tellHosts(told(HERE, 'off', { on: false }), told(BOX))
  expect(ownAccount(BOX)).toBe('Local configuration')
})
