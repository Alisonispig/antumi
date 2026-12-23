import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { hostLocation, type HostKey } from '../shared/backend-location'

// Which hosts the user has switched on, beside the app's other preferences: it decides which cores
// there are to ask, so it cannot be one of core's own settings.

const Switches = z.object({ on: z.array(z.unknown()) })

const isHostKey = (key: unknown): key is HostKey => hostLocation(key) !== null

// `absent` before the first change to them; `unreadable` for a file that names no host, which is left
// as it is until the user changes one.
export async function readHostSwitches(file: string): Promise<HostKey[] | 'absent' | 'unreadable'> {
  try {
    const on = Switches.parse(JSON.parse(await readFile(file, 'utf8'))).on.filter(isHostKey)
    if (on.length) return [...new Set(on)]
    console.error(`[antumi] ${file} names no host; connecting to this machine only`)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'absent'
    console.error(`[antumi] ${file} cannot be read; connecting to this machine only`, error)
  }
  return 'unreadable'
}

export async function writeHostSwitches(file: string, on: readonly HostKey[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  await writeFile(temporary, JSON.stringify({ on }, null, 2))
  await rename(temporary, file)
}
