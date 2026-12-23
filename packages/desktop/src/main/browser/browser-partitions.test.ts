import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostKey } from '../../shared/backend-location'
import { machinePartition, SHARED_PARTITION } from './browser-machine'
import { BrowserPartitions } from './browser-partitions'

const ID = 'aaaaaaaa-6a4c-4a6e-9d55-0d1f5c7f3c11'
const says = (id: string | null) => async () => id
const alone = () => false

let dir: string
let file: string
const start = (host: HostKey = 'local', settled = true) => BrowserPartitions.load(file, { host, settled })
const recorded = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'antumi-partitions-'))
  file = join(dir, 'browser-partitions.json')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

describe('the shared partition', () => {
  it('is this machine\'s on a fresh install, recorded before any tab opens', async () => {
    const partitions = await start()
    expect(await recorded()).toEqual({ partitions: [{ partition: SHARED_PARTITION, hosts: ['local'] }] })
    const ask = vi.fn(says(ID))
    expect(await partitions.resolve('local', ask, alone)).toBe(SHARED_PARTITION)
    expect(ask).not.toHaveBeenCalled()
  })

  it('is a server\'s where the app is on one, and stays so when the app is on this machine next', async () => {
    await start('ssh:box')
    const next = await start('local')
    expect(await next.resolve('local', says(null), alone)).toBe(machinePartition('local', null))
    expect(await next.resolve('ssh:box', says(null), alone)).toBe(SHARED_PARTITION)
  })

  it('is only lent to this machine while it stands in for a server that did not start', async () => {
    const standIn = await start('local', false)
    expect(await standIn.resolve('local', says(null), alone)).toBe(SHARED_PARTITION)
    expect(existsSync(file)).toBe(false)
    expect(await (await start('ssh:box')).resolve('ssh:box', says(null), alone)).toBe(SHARED_PARTITION)
  })
})

describe('a machine\'s partition', () => {
  it('is the same after a restart', async () => {
    const first = await start()
    const named = await first.resolve('ssh:a', says(ID), alone)
    const unnamed = await first.resolve('ssh:b', says(null), alone)
    expect(named).toBe(machinePartition('ssh:a', ID))
    const next = await start()
    // Known by its place: what its core says now, or that it says nothing, changes nothing.
    expect(await next.resolve('ssh:a', says(null), alone)).toBe(named)
    expect(await next.resolve('ssh:b', says(null), alone)).toBe(unnamed)
  })

  it('stays when its core gains an id, which then finds it under another alias', async () => {
    const before = await (await start()).resolve('ssh:a', says(null), alone)
    const upgraded = await start()
    await upgraded.learnId('ssh:a', says(ID))
    expect(await upgraded.resolve('ssh:a', says(ID), alone)).toBe(before)
    expect(await (await start()).resolve('ssh:renamed', says(ID), alone)).toBe(before)
    // The new name is on record too.
    expect(await (await start()).resolve('ssh:renamed', says(null), alone)).toBe(before)
    expect(await recorded()).toMatchObject({ partitions: [{}, { partition: before, hosts: ['ssh:a', 'ssh:renamed'], hostId: ID }] })
  })

  it('is its own for a second place giving the same id at once, for good, without the id', async () => {
    const partitions = await start()
    const [first, second] = await Promise.all([partitions.resolve('ssh:a', says(ID), alone), partitions.resolve('ssh:copy', says(ID), alone)])
    expect(first).toBe(machinePartition('ssh:a', ID))
    expect(second).toBe(machinePartition('ssh:copy', null))
    await partitions.learnId('ssh:copy', says(ID))
    expect(await recorded()).toEqual({ partitions: [
      { partition: SHARED_PARTITION, hosts: ['local'] },
      { partition: first, hosts: ['ssh:a'], hostId: ID },
      { partition: second, hosts: ['ssh:copy'] }
    ] })
    expect(await (await start()).resolve('ssh:copy', says(ID), alone)).toBe(second)
  })

  it('is left to the place that had it first once two that shared it are connected together', async () => {
    const partitions = await start()
    const first = await partitions.resolve('ssh:a', says(ID), alone)
    expect(await (await start()).resolve('ssh:copy', says(ID), alone)).toBe(first)
    const both = await start()
    const connected = (host: string) => host === 'ssh:a' || host === 'ssh:copy'
    // The copy opens a tab first, and still does not take it.
    const own = await both.resolve('ssh:copy', says(ID), connected)
    expect(own).not.toBe(first)
    expect(await both.resolve('ssh:a', says(ID), connected)).toBe(first)
    expect(await (await start()).resolve('ssh:copy', says(ID), alone)).toBe(own)
  })
})

describe('a record that cannot be read', () => {
  it.each(['{not json', '{"partitions":[{"partition":"persist:antumi-plugin-x","hosts":["local"]}]}', '{"partitions":[{"partition":"persist:antumi-browser","hosts":["local"]},{"partition":"persist:antumi-browser-a","hosts":["local"]}]}'])('gives nobody the shared partition and is left as it is: %s', async (text) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await writeFile(file, text)
    const partitions = await start()
    expect(await partitions.resolve('local', says(ID), alone)).toBe(machinePartition('local', ID))
    expect(await partitions.resolve('ssh:b', says(null), alone)).toBe(machinePartition('ssh:b', null))
    expect(await readFile(file, 'utf8')).toBe(text)
    expect(logged).toHaveBeenCalledOnce()
  })
})

it('does not stop the browser when the record cannot be written', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  await mkdir(`${file}.tmp`)
  const partitions = await start()
  expect(await partitions.resolve('local', says(null), alone)).toBe(SHARED_PARTITION)
  expect(await partitions.resolve('ssh:a', says(ID), alone)).toBe(machinePartition('ssh:a', ID))
  expect(logged).toHaveBeenCalled()
  expect(existsSync(file)).toBe(false)
})
