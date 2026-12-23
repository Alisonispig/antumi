import { useGaveUp, useOutOfReach } from '../host-links'
import { useHostKey } from '../host-scope'
import { ContextMenu, MenuItem, type MenuPoint } from './ContextMenu'
import { SeeHost } from './HostAway'
import { WarningIcon } from './icons'

// Under the header of a conversation, task or group chat whose computer is out of reach: what is
// there can be read, and what would act on it is out of use (`inert`) until that computer is back.
export function OutOfReachNotice() {
  const host = useHostKey()
  const reason = useOutOfReach()
  const failed = useGaveUp(host)
  return reason && <p className="out-of-reach-notice" role="status"><WarningIcon />{reason}{failed && <SeeHost host={host} className="link-button" />}</p>
}

// In place of a row's menu, whose every action needs its computer.
export function OutOfReachMenu({ at, onClose }: { at: MenuPoint; onClose: () => void }) {
  const reason = useOutOfReach() ?? ''
  return <ContextMenu at={at} label={reason} onClose={onClose}><MenuItem label={reason} disabled onSelect={onClose} /></ContextMenu>
}
