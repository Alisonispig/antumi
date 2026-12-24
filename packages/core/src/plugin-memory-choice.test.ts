import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backendService, pluginFixture } from './plugin-fixtures'

const SCOPES = ['conversations:content', 'conversations:send'].map((scope) => ({ scope }))
const KEY = [{ key: 'key', type: 'secret', label: 'Key', required: true }]

describe('which plugin is the memory store', () => {
  let root: string
  let backend: Awaited<ReturnType<typeof backendService>>
  const open = () => backendService(root, {}, undefined, '0.23.4-beta.4')
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'antumi-memory-choice-')); backend = await open() })
  afterEach(async () => { await backend.close(); await rm(root, { recursive: true, force: true }) })

  const install = async (id: string, { settings, features = ['memoryRecall'], version }: { settings?: unknown[]; features?: string[]; version?: string } = {}) => {
    const from = path.join(root, `input-${id}`)
    await pluginFixture(from, { id, version, source: null, behavior: { features }, extra: {
      engines: { antumi: '>=0.23.4-beta.4' }, access: { antumi: SCOPES }, contributes: { memory: { label: id }, ...(settings ? { settings } : {}) }
    } })
    return backend.plugins.install({ kind: 'local', path: from })
  }
  const store = () => backend.plugins.memoryStore()?.id ?? null
  const standing = () => Object.fromEntries(backend.plugins.list().map(({ id, memoryHeldBy, memoryUnchosen }) => [id, memoryUnchosen ? 'pick' : memoryHeldBy ?? null]))
  const restart = async () => { await backend.close(); backend = await open() }

  it('is the only one there is, and stays it whatever is installed, set up or turned on beside it', async () => {
    await install('b.one')
    expect(store()).toBe('b.one')
    await install('a.two', { settings: KEY })
    expect(standing()).toEqual({ 'b.one': null, 'a.two': null })
    await backend.plugins.saveSettings('a.two', { key: 'k' })
    expect(standing()).toEqual({ 'b.one': null, 'a.two': 'b.one' })
    await backend.plugins.setEnabled('a.two', false)
    await backend.plugins.setEnabled('a.two', true)
    expect(store()).toBe('b.one')
    await restart()
    expect([store(), standing()]).toEqual(['b.one', { 'b.one': null, 'a.two': 'b.one' }])
  })

  it('is the one the user picks, across a restart', async () => {
    await install('b.one')
    await install('a.two')
    expect(await backend.plugins.useMemoryStore('a.two')).not.toHaveProperty('memoryHeldBy')
    expect([store(), standing()]).toEqual(['a.two', { 'b.one': 'a.two', 'a.two': null }])
    await restart()
    expect(store()).toBe('a.two')
  })

  it('waits for the first one set up, which then is it', async () => {
    await install('a.one', { settings: KEY })
    expect(store()).toBeNull()
    await install('b.two')
    expect(store()).toBe('b.two')
    await backend.plugins.saveSettings('a.one', { key: 'k' })
    expect(store()).toBe('b.two')
  })

  it('stays the chosen one while that lacks a setting, with nothing in its place', async () => {
    await install('a.one', { settings: [{ ...KEY[0], required: false }] })
    await install('b.two')
    await install('a.one', { settings: KEY, version: '1.0.1' })
    expect([store(), standing()]).toEqual([null, { 'a.one': null, 'b.two': 'a.one' }])
    await backend.plugins.saveSettings('a.one', { key: 'k' })
    expect(store()).toBe('a.one')
  })

  it('passes to the one other left when turned off or uninstalled, and does not go back by itself', async () => {
    await install('a.one')
    await install('b.two')
    await backend.plugins.setEnabled('a.one', false)
    expect(store()).toBe('b.two')
    await backend.plugins.setEnabled('a.one', true)
    expect([store(), standing()]).toEqual(['b.two', { 'a.one': 'b.two', 'b.two': null }])
    await backend.plugins.uninstall('b.two')
    expect(store()).toBe('a.one')
  })

  it('is none until the user picks when several are left', async () => {
    for (const id of ['a.one', 'b.two', 'c.three']) await install(id)
    await backend.plugins.uninstall('a.one')
    expect([store(), standing()]).toEqual([null, { 'b.two': 'pick', 'c.three': 'pick' }])
    await restart()
    expect([store(), standing()]).toEqual([null, { 'b.two': 'pick', 'c.three': 'pick' }])
    await backend.plugins.useMemoryStore('c.three')
    expect([store(), standing()]).toEqual(['c.three', { 'b.two': 'c.three', 'c.three': null }])
  })

  it('comes back as it was after every plugin was turned off together', async () => {
    await install('a.one')
    await install('b.two')
    await backend.plugins.useMemoryStore('b.two')
    await backend.plugins.setAllOff(true)
    expect(store()).toBeNull()
    await restart()
    await backend.plugins.setAllOff(false)
    expect(store()).toBe('b.two')
  })

  it('is kept while the record of the chosen one is one only a newer Antumi can read', async () => {
    await install('a.one')
    await install('b.two')
    await backend.close()
    const file = path.join(root, 'plugins', 'active.json')
    const saved: { plugins: { manifest: { id: string }; versions: unknown }[] } = JSON.parse(await readFile(file, 'utf8'))
    for (const record of saved.plugins) if (record.manifest.id === 'a.one') record.versions = 'later'
    await writeFile(file, JSON.stringify(saved))
    backend = await open()
    expect([store(), standing()]).toEqual([null, { 'b.two': 'a.one' }])
  })

  it('cannot be one that is off, not set up, not a store or that answers no recall', async () => {
    await install('a.one')
    await install('b.unset', { settings: KEY })
    await install('c.mute', { features: ['view'] })
    await install('d.off')
    await backend.plugins.setEnabled('d.off', false)
    await pluginFixture(path.join(root, 'plain'), { id: 'e.plain' })
    await backend.plugins.install({ kind: 'local', path: path.join(root, 'plain') })
    for (const [id, why] of [['b.unset', '必填设置'], ['c.mute', '更新'], ['d.off', '停用'], ['e.plain', '不能用作记忆库'], ['f.none', '未安装']] as const) {
      await expect(backend.plugins.useMemoryStore(id)).rejects.toThrow(why)
    }
    expect(store()).toBe('a.one')
  })
})
