import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { HostKey } from '../../shared/backend-location'
import { machinePartition, SHARED_PARTITION, validHostId } from './browser-machine'

// Which session (Electron partition) each machine's tabs live in, kept in the app's userData: a
// machine keeps the one it was first given, sign-ins included, whatever it is called or says of
// itself later. Nothing here ever deletes a partition's data.

const Assignment = z.object({
  partition: z.string().regex(/^persist:antumi-browser(?:-[0-9a-z-]+)?$/),
  // Every place the machine was reached at under this partition, oldest first.
  hosts: z.array(z.string().min(1)),
  hostId: z.string().optional()
})
type Assignment = z.infer<typeof Assignment>
const distinct = (values: readonly string[]) => new Set(values).size === values.length
const PartitionRecord = z.object({ partitions: z.array(Assignment) }).refine(({ partitions }) =>
  distinct(partitions.map((each) => each.partition)) && distinct(partitions.flatMap((each) => each.hosts)) && distinct(partitions.flatMap((each) => each.hostId ?? [])))

// The host the app is on as it starts. Not settled where it only stands in for the chosen one,
// which did not start.
export type CurrentHost = { host: HostKey; settled: boolean }

async function readRecord(file: string): Promise<Assignment[] | 'absent' | 'unreadable'> {
  try {
    return PartitionRecord.parse(JSON.parse(await readFile(file, 'utf8'))).partitions
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'absent'
    console.error(`[antumi] ${file} cannot be read; the browser runs without it`, error)
    return 'unreadable'
  }
}

export class BrowserPartitions {
  // What each machine has in this run: its tabs may be open in it, so another needs its own.
  private readonly held = new Map<string, string>()
  private writing: Promise<void> = Promise.resolve()

  private constructor(private readonly file: string, private readonly assignments: Assignment[], private readonly kept: boolean) {}

  // Without a record yet, the partition every machine used to share goes to the one the app is on.
  // One that only stands in for a server that did not start uses it as before for this run, and
  // nothing is recorded, so the server still gets its sign-ins once it is back.
  // A record that is there but cannot be read does not say whose the shared partition is, so no
  // machine gets it: each goes by its own name for this run, and the file is left for the next one.
  static async load(file: string, current: CurrentHost): Promise<BrowserPartitions> {
    const record = await readRecord(file)
    if (record === 'unreadable') return new BrowserPartitions(file, [], false)
    if (record !== 'absent') return new BrowserPartitions(file, record, true)
    const partitions = new BrowserPartitions(file, [{ partition: SHARED_PARTITION, hosts: [current.host] }], current.settled)
    await partitions.save()
    return partitions
  }

  // The partition for a machine's tabs, asked before its first one opens. By the place it is
  // reached at, else by its id (a renamed ssh alias), else a new one; whichever it is, recorded.
  async resolve(host: HostKey, hostId: () => Promise<string | null>, connected: (host: string) => boolean): Promise<string> {
    const known = this.assignments.find((each) => each.hosts.includes(host))
    if (known && !this.inUse(known, host, connected)) return this.hold(host, known.partition)
    const id = known ? null : validHostId(await hostId())
    const same = id ? this.assignments.find((each) => each.hostId === id) : undefined
    let partition: string
    if (same && !this.inUse(same, host, connected)) {
      same.hosts.push(host)
      partition = same.partition
    } else {
      // Two places giving one id at once (a copied VM, two aliases of a server) have a way out
      // each, so the second has a partition each too, from now on, and the id stays the first's.
      if (known) known.hosts = known.hosts.filter((each) => each !== host)
      const own = known || same ? null : id
      partition = this.unused(machinePartition(host, own))
      this.assignments.push({ partition, hosts: [host], ...(own ? { hostId: own } : {}) })
    }
    this.hold(host, partition)
    await this.save()
    return partition
  }

  // Adds the id of a machine that has a partition already, so a renamed alias finds it later.
  async learnId(host: HostKey, hostId: () => Promise<string | null>): Promise<void> {
    const known = this.assignments.find((each) => each.hosts.includes(host))
    if (!this.kept || !known || known.hostId) return
    const id = validHostId(await hostId())
    if (!id || known.hostId || !known.hosts.includes(host) || this.assignments.some((each) => each.hostId === id)) return
    known.hostId = id
    await this.save()
  }

  // Whether another machine has the partition in this run, or was given it earlier and is connected
  // now: it may only not have opened a tab yet.
  private inUse(assignment: Assignment, host: HostKey, connected: (host: string) => boolean): boolean {
    for (const [other, partition] of this.held) if (other !== host && partition === assignment.partition) return true
    const at = assignment.hosts.indexOf(host)
    return assignment.hosts.slice(0, at === -1 ? undefined : at).some((other) => connected(other))
  }

  private hold(host: HostKey, partition: string): string {
    this.held.set(host, partition)
    return partition
  }

  private unused(name: string): string {
    const taken = new Set(this.assignments.map((each) => each.partition))
    let partition = name
    for (let next = 2; taken.has(partition); next++) partition = `${name}-${next}`
    return partition
  }

  // A record that cannot be written costs the next run its answer, not this one its browser.
  private save(): Promise<void> {
    if (!this.kept) return Promise.resolve()
    const text = JSON.stringify({ partitions: this.assignments }, null, 2)
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const temporary = `${this.file}.tmp`
      await writeFile(temporary, text)
      await rename(temporary, this.file)
    }).catch((error: unknown) => console.error('[antumi] the browser partitions were not recorded', error))
    return this.writing
  }
}
