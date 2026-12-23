import { randomUUID } from 'node:crypto'
import type { CallbackResponse, WebRequestFilter } from 'electron'
import { BROWSER_HOST_DECISION_WAIT_MS, isLocalHost, type BrowserNavigationOutcome } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { refusedFromElsewhere } from './own-network'
import type { Tab } from './tabs'

export type HostCheck = { checkId: string; tabId: string; conversationId: string | null; host: string; url: string }
// A popup's page belongs to its tab at the gate, but no tab reports what was blocked in it.
type GatedTab = Pick<Tab, 'id' | 'conversationId' | 'host'> & { popup?: boolean }
export type GateOutcome = BrowserNavigationOutcome | 'refused'

type GatedRequest = { url: string; resourceType: string; webContentsId?: number }
export type GatedSession = {
  webRequest: { onBeforeRequest(filter: WebRequestFilter, listener: (details: GatedRequest, callback: (response: CallbackResponse) => void) => void): void }
}

// Whether a request is a page-level navigation the gate has a say in: a top frame going to a
// web host outside local development. Everything a page loads for itself passes.
export function gatedHost(request: Pick<GatedRequest, 'url' | 'resourceType'>): string | null {
  if (request.resourceType !== 'mainFrame') return null
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return isLocalHost(url.hostname) ? null : url.hostname
}

// Holds every top-level navigation to a site outside local development until core says whether
// the user allows it. The core asked is the one of the tab's own machine. One place for all of them: the agent's goto, a link the user clicks in the
// live view, a redirect. Core keeps the policy; the gate only asks.
// It holds them in the network stack rather than through the tab's debugger: a page whose requests
// pass through DevTools interception is one Cloudflare's challenge never clears, however often
// the user ticks its box.
export class HostGate {
  private readonly pending = new Map<string, { host: HostKey; resolve: (allow: boolean) => void; timer: NodeJS.Timeout }>()
  // Why the tab's last navigation was stopped, for the navigate call to report.
  private readonly blocked = new Map<string, GateOutcome>()
  private readonly sessions = new WeakSet<GatedSession>()

  constructor(
    private readonly tabOf: (webContentsId: number) => GatedTab | null,
    private readonly ask: (host: HostKey, check: HostCheck) => void
  ) {}

  // Once per session: a session takes a single listener, and every tab in it shares this one.
  // fromElsewhere: its tabs are another machine's and yet go out from this computer, whose own
  // addresses they are kept from, in a frame as well: a snapshot reads what is in one.
  install(session: GatedSession, fromElsewhere = false): void {
    if (this.sessions.has(session)) return
    this.sessions.add(session)
    session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'], types: fromElsewhere ? ['mainFrame', 'subFrame'] : ['mainFrame'] }, (request, callback) => {
      if (fromElsewhere && refusedFromElsewhere(request.url)) {
        const tab = request.resourceType === 'mainFrame' && request.webContentsId !== undefined ? this.tabOf(request.webContentsId) : null
        if (tab && !tab.popup) this.blocked.set(tab.id, 'refused')
        callback({ cancel: true })
        return
      }
      const host = gatedHost(request)
      const tab = host && request.webContentsId !== undefined ? this.tabOf(request.webContentsId) : null
      if (!host || !tab) {
        callback({})
        return
      }
      void this.check(tab.host, { checkId: randomUUID(), tabId: tab.id, conversationId: tab.conversationId, host, url: request.url }).then((outcome) => {
        if (outcome === 'done') {
          callback({})
        } else {
          if (!tab.popup) this.blocked.set(tab.id, outcome)
          callback({ cancel: true })
        }
      })
    })
  }

  private check(host: HostKey, check: HostCheck): Promise<BrowserNavigationOutcome> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(check.checkId)
        resolve('awaiting-host')
      }, BROWSER_HOST_DECISION_WAIT_MS)
      this.pending.set(check.checkId, {
        host,
        resolve: (allow) => {
          clearTimeout(timer)
          this.pending.delete(check.checkId)
          resolve(allow ? 'done' : 'denied')
        },
        timer
      })
      this.ask(host, check)
    })
  }

  // Only the core that was asked can answer; another's answer is as one to no check.
  resolve(host: HostKey, checkId: string, allow: boolean): void {
    const entry = this.pending.get(checkId)
    if (entry?.host === host) entry.resolve(allow)
  }

  // The outcome of the tab's last blocked navigation, once; done when nothing was blocked.
  takeOutcome(tabId: string): GateOutcome {
    const outcome = this.blocked.get(tabId) ?? 'done'
    this.blocked.delete(tabId)
    return outcome
  }

  cancel(host: HostKey): void {
    for (const entry of this.pending.values()) if (entry.host === host) entry.resolve(false)
  }

  cancelAll(): void {
    for (const entry of this.pending.values()) entry.resolve(false)
  }
}
