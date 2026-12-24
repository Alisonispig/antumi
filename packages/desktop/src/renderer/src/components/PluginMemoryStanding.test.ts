import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { createRpcClient, type PluginInfo, type RpcConnection } from '@antumi/protocol'
import { PluginInstalledRow } from './PluginInstalledRow'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return {
    ...zustand,
    create: <T>() => (initializer: StateCreator<T>) => {
      const store = zustand.create(initializer)
      return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
    }
  }
})

const connection = (features: readonly string[]): RpcConnection => ({ ...createRpcClient(vi.fn()), features, close() {}, closed: Promise.resolve() })
const plugin = (id: string, extra: Partial<PluginInfo> = {}): PluginInfo => ({ id, name: id, version: '1.0.0', sources: [], pages: [], enabled: true, versions: ['1.0.0'], origin: { kind: 'local', path: '/p' }, problem: null, memory: { label: id }, ...extra })
const row = (shown: PluginInfo, features = ['plugin-memory']) => {
  testCore.setState({ rpc: connection(features), plugins: [plugin('acme.mem'), shown] })
  return renderToStaticMarkup(createElement(PluginInstalledRow, { plugin: shown, pets: [], busy: false, updating: false, status: null, marketOn: false, accessOn: false, devMode: false, updatable: false, run: async () => {} }))
}

describe('a plugin that could be the memory store', () => {
  afterEach(() => testCore.setState({ rpc: null, plugins: null }))

  it('says who is it and offers to be used instead', () => {
    const html = row(plugin('b.other', { memoryHeldBy: 'acme.mem' }))
    expect(html).toContain('现在用的是「acme.mem」')
    expect(html).toContain('>用这个</button>')
    expect(html).not.toContain('>记忆库</span>')
  })

  it('asks to be picked while several could be and none is', () => {
    const html = row(plugin('b.other', { memoryUnchosen: true }))
    expect(html).toContain('请选一个')
    expect(html).toContain('>用这个</button>')
    expect(html).not.toContain('>记忆库</span>')
  })

  it('is marked when it is the store, and offers nothing on a core without memory stores', () => {
    expect(row(plugin('b.other'))).toContain('>记忆库</span>')
    expect(row(plugin('b.other'))).not.toContain('用这个')
    expect(row(plugin('b.other', { memoryHeldBy: 'acme.mem' }), [])).not.toContain('用这个')
  })
})
