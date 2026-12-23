import { z } from 'zod'
import { BackendLocation, type HostKey } from '../shared/backend-location'
import { NoticeTarget } from './watched-backends'

// What the renderer says and where a click leads; the target is handed back as it came. A notice
// from the backend left behind carries its location instead of a host this app is on.
const Notice = z.object({ title: z.string().max(200), body: z.string().max(1000), target: z.unknown(), watched: BackendLocation.optional() })

// What a click opens: something of a host this app is on, or of the backend left behind, whose
// switch the window confirms; null where that names nothing the app could open after it.
export type NoticeClick = { host: HostKey; target: unknown } | { location: BackendLocation; target: NoticeTarget } | null

// A notice of a host the app is not on is not shown: its click would open the same id of another.
export function readNotice(named: unknown, notice: unknown, connected: (host: unknown) => HostKey | null): { title: string; body: string; click: NoticeClick } | null {
  const parsed = Notice.safeParse(notice)
  if (!parsed.success) return null
  const { title, body, target, watched } = parsed.data
  if (watched) {
    const wanted = NoticeTarget.safeParse(target)
    return { title, body, click: wanted.success ? { location: watched, target: wanted.data } : null }
  }
  const host = connected(named)
  return host && { title, body, click: { host, target } }
}
