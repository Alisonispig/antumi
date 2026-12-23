import { describe, expect, it } from 'vitest'
import { inOwnNetwork, isPageAddress, refusedFromElsewhere } from './own-network'

const nameIn = (url: string) => new URL(url).hostname

describe('inOwnNetwork', () => {
  it('knows this computer and its network in every spelling of a literal address', () => {
    for (const url of [
      'http://localhost/', 'http://LOCALHOST./', 'http://app.localhost/', 'http://site.test/', 'http://127.0.0.1/', 'http://127.8.9.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0/',
      'http://10.0.0.1/', 'http://172.16.0.1/', 'http://172.31.255.255/', 'http://192.168.1.1/', 'http://169.254.169.254/',
      'http://[::1]/', 'http://[::]/', 'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:192.168.0.1]/'
    ]) expect(inOwnNetwork(nameIn(url)), url).toBe(true)
  })

  it('takes nothing else for it', () => {
    for (const url of ['https://example.com/', 'http://8.8.8.8/', 'http://172.32.0.1/', 'http://172.15.0.1/', 'http://192.169.0.1/', 'http://11.0.0.1/', 'http://[2606:4700::1111]/', 'http://10.example.com/', 'http://localhost.example.com/', 'http://[::ffff:8.8.8.8]/']) {
      expect(inOwnNetwork(nameIn(url)), url).toBe(false)
    }
  })
})

it('keeps files of this computer, too, from a tab of another machine', () => {
  expect(refusedFromElsewhere('file:///etc/hosts')).toBe(true)
  expect(refusedFromElsewhere('http://localhost:3000/')).toBe(true)
  expect(refusedFromElsewhere('https://forum.example/login')).toBe(false)
  expect(refusedFromElsewhere('about:blank')).toBe(false)
})

describe('isPageAddress', () => {
  it('is the web, and what a page makes for itself', () => {
    for (const url of ['http://localhost:3000/', 'https://example.com/a', 'about:blank', 'about:blank#a', 'about:srcdoc', 'data:text/html,hi', 'blob:https://example.com/1']) expect(isPageAddress(url), url).toBe(true)
  })

  it('is nothing of this computer\'s, whichever scheme names it', () => {
    for (const url of ['file:///etc/hosts', 'FILE:///etc/hosts', 'file://server/share', 'chrome://version', 'devtools://devtools/a', 'view-source:file:///etc/hosts', 'view-source:https://example.com/', 'javascript:alert(1)', 'about:gpu', 'filesystem:https://a/b', 'antumi-preview://local/etc/hosts', 'ftp://a/b', 'not a url']) expect(isPageAddress(url), url).toBe(false)
  })
})
