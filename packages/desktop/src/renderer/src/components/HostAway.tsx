import type { ConnectedHost } from '../../../shared/backend-location'
import { hostLevel, hostStatus, useHostOf } from '../backend-location-labels'
import { useBackendLocation } from '../backend-location-state'
import { answers, useChoosesHost } from '../host-choice'
import { hostName } from '../host-links'
import { useCore, useHostKey } from '../host-scope'
import { t } from '../i18n'
import { setSettingsOpen } from '../window-store'
import { StatusDot } from './RowStatus'
import { SettingsRow } from './SettingsControls'

// The host of this page where it cannot be asked for what the page shows; null where it can, and with
// one host, whose own notices say so.
export function useHostAway(): ConnectedHost | null {
  const host = useHostOf(useHostKey())
  const connected = useCore((s) => s.connection === 'connected')
  return useChoosesHost() && host && !(connected && answers(host)) ? host : null
}

// How it stands, and the way to its row in 运行位置, where what can be done about it is.
export function HostAway() {
  const host = useHostAway()
  if (!host) return null
  const name = hostName(host.key)
  const text = host.mismatch ? t('HostChoice.awayMismatch', { host: name })
    : host.state === 'starting' || host.state === 'up' ? t('HostChoice.awayStarting', { host: name })
    : t('HostChoice.away', { host: name })
  const show = () => {
    useBackendLocation.setState({ open: host.key })
    setSettingsOpen(true, 'backend-location')
  }
  return (
    <div className="settings-card host-away" role="status">
      <SettingsRow
        label={name}
        description={text}
        control={() => <><StatusDot status={{ text: hostStatus(host), level: hostLevel(host) }} /><button type="button" className="button" onClick={show}>{t('BackendLocation.see')}</button></>}
      />
    </div>
  )
}
