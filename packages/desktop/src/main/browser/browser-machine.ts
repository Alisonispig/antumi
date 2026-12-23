import { createHash } from 'node:crypto'
import type { HostKey } from '../../shared/backend-location'
import type { DownloadMirror } from './browser-downloads'

// This machine's tabs, whose sign-ins outlive the app, apart from its own UI's.
const LOCAL_PARTITION = 'persist:antumi-browser'

// A machine whose core uses the built-in browser: its tabs have a session, a way out and a place
// for downloads of their own (docs/REMOTE.md 内置浏览器).
export type BrowserMachine = {
  host: HostKey
  // What that core calls its machine, null for one too old to say. Asked before its first tab opens.
  hostId(): Promise<string | null>
  // Where its tabs go out, so a page reaches what that machine does, its localhost included; null
  // for this machine's own way out.
  proxy: string | null
  // Puts a finished download where core there reads it; null where that is this machine.
  mirror: DownloadMirror | null
}

// Where a machine's core finds the host, with the token that is that machine's alone.
export type BrowserEntry = { port: number; token: string }

const HOST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

// The session a machine's tabs live in. Chromium's proxy is per session and its SOCKS5 has no
// authentication, so a way out of its own takes a session of its own. Named by the machine's id,
// which survives a renamed ssh alias; by the place it is reached at without one. The name becomes a
// folder, and the id is another machine's word, so nothing but an id is taken as one.
export function machinePartition(host: HostKey, hostId: string | null): string {
  if (host === 'local') return LOCAL_PARTITION
  const id = hostId?.toLowerCase()
  return `${LOCAL_PARTITION}-${id && HOST_ID.test(id) ? id : `at-${createHash('sha256').update(host).digest('hex').slice(0, 32)}`}`
}
