import type { HostKey } from '../../../shared/backend-location'
import { hostName } from '../host-links'
import { t } from '../i18n'
import { ChatPicker } from './ChatPicker'
import { hostColor } from './HostMark'

// Keeps a list of several computers to one of them; null is all.
export function HostFilterPicker({ hosts, value, onChange }: { hosts: readonly HostKey[]; value: HostKey | null; onChange: (host: HostKey | null) => void }) {
  return (
    <ChatPicker
      label={t('HostMark.computer')}
      value={value ?? ''}
      placeholder={t('HostMark.allComputers')}
      options={[{ value: '', label: t('HostMark.allComputers') }, ...hosts.map((host) => ({ value: host, label: hostName(host), icon: <span className="host-mark-dot" data-project-color={hostColor(host)} aria-hidden="true" /> }))]}
      size="large"
      placement="below"
      onChange={(picked) => onChange(hosts.find((host) => host === picked) ?? null)}
    />
  )
}
