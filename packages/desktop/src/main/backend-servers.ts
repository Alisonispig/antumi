import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SavedSshServer } from '../shared/backend-location'

// The servers the user added. A plain array, newest first; a file that cannot be read is no servers
// rather than an error.

// How many can be added; whoever adds one checks, so none is dropped to make room.
export const SAVED_SERVER_LIMIT = 20

export async function readSavedServers(file: string): Promise<SavedSshServer[]> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (!Array.isArray(raw)) return []
    const servers: SavedSshServer[] = []
    const seen = new Set<string>()
    for (const entry of raw) {
      const parsed = SavedSshServer.safeParse(entry)
      if (!parsed.success || seen.has(parsed.data.host)) continue
      seen.add(parsed.data.host)
      servers.push(parsed.data)
    }
    return servers
  } catch {
    return []
  }
}

export async function writeSavedServers(file: string, servers: SavedSshServer[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  await writeFile(temporary, JSON.stringify(servers, null, 2))
  await rename(temporary, file)
}
