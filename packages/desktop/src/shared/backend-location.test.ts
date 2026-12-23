import { describe, expect, it } from 'vitest'
import { hostKey, sameLocation } from './backend-location'

describe('hostKey', () => {
  it('names each kind of place', () => {
    expect(hostKey({ kind: 'local' })).toBe('local')
    expect(hostKey({ kind: 'wsl', distro: 'Ubuntu-24.04' })).toBe('wsl:Ubuntu-24.04')
    expect(hostKey({ kind: 'ssh', host: 'dev@box' })).toBe('ssh:dev@box')
  })

  it('stays the same when the user consents to shared storage', () => {
    expect(hostKey({ kind: 'ssh', host: 'box', allowSharedStorage: true })).toBe(hostKey({ kind: 'ssh', host: 'box' }))
  })

  it('tells a distro and a server of one name apart', () => {
    expect(sameLocation({ kind: 'wsl', distro: 'dev' }, { kind: 'ssh', host: 'dev' })).toBe(false)
    expect(sameLocation({ kind: 'wsl', distro: 'local' }, { kind: 'local' })).toBe(false)
    expect(sameLocation({ kind: 'ssh', host: 'dev' }, { kind: 'ssh', host: 'dev', allowSharedStorage: true })).toBe(true)
  })
})
