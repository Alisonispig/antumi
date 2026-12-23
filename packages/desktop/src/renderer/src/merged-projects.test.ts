import { describe, expect, it } from 'vitest'
import type { HostKey } from '../../shared/backend-location'
import { mergeProjects } from './merged-projects'

const HERE: HostKey = 'local'
const BOX: HostKey = 'ssh:dev@box'
const NAS: HostKey = 'ssh:dev@nas'
const KEY = 'github.com/acme/app'

describe('one repository on several computers', () => {
  it('is one project, this computer first', () => {
    const merged = mergeProjects([{ host: BOX, value: { '/srv/app': KEY } }, { host: HERE, value: { '/code/app': KEY } }, { host: NAS, value: { '/data/app': KEY } }])
    expect(merged.places(NAS, '/data/app')).toEqual([{ host: HERE, project: '/code/app' }, { host: BOX, project: '/srv/app' }, { host: NAS, project: '/data/app' }])
    expect(new Set([merged.id(HERE, '/code/app'), merged.id(BOX, '/srv/app'), merged.id(NAS, '/data/app')]).size).toBe(1)
  })

  it('stays apart everywhere where one computer has it twice', () => {
    const merged = mergeProjects([{ host: HERE, value: { '/code/app': KEY, '/code/app-2': KEY } }, { host: BOX, value: { '/srv/app': KEY } }])
    expect(merged.places(BOX, '/srv/app')).toEqual([{ host: BOX, project: '/srv/app' }])
    expect(merged.id(HERE, '/code/app')).not.toBe(merged.id(HERE, '/code/app-2'))
  })

  it('never goes by what has no key, at the same path or not', () => {
    const merged = mergeProjects([{ host: HERE, value: { '/code/app': null } }, { host: BOX, value: { '/code/app': null } }])
    expect(merged.places(HERE, '/code/app')).toEqual([{ host: HERE, project: '/code/app' }])
    expect(merged.id(HERE, '/code/app')).not.toBe(merged.id(BOX, '/code/app'))
  })

  it('leaves out what a computer that cannot say has', () => {
    const merged = mergeProjects([{ host: HERE, value: { '/code/app': KEY } }, { host: BOX, value: {} }])
    expect(merged.places(HERE, '/code/app')).toEqual([{ host: HERE, project: '/code/app' }])
  })
})
