import { useEffect } from 'react'
import { useFeatureTour } from '../feature-tour-controller'
import { t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { useReleaseNotes } from '../release-notes-state'
import { useWindow } from '../window-store'
import './menu-tip.css'

export function finishMenuTip(): void {
  if (!usePreferences.getState().menuTipDone) setPreference('menuTipDone', true)
}

// Tells someone who has used the app with the menu expanded, once, that it can collapse.
export function MenuTip({ onCollapse }: { onCollapse: () => void }) {
  const done = usePreferences((s) => s.menuTipDone)
  const collapsed = usePreferences((s) => s.sidebarMenuCollapsed)
  // 'new' is not yet known to be a first launch or not.
  const setup = usePreferences((s) => s.setup.status)
  const busy = useWindow((s) => s.marketOpen)
  const touring = useFeatureTour((s) => s.step !== null)
  const reading = useReleaseNotes((s) => s.open)

  // Found on their own, however they got there.
  useEffect(() => { if (collapsed) finishMenuTip() }, [collapsed])

  if (done || collapsed || setup === 'new' || setup === 'active' || busy || touring || reading) return null

  return (
    <div className="menu-tip" role="dialog" aria-labelledby="menu-tip-title" data-pet-avoid>
      <strong id="menu-tip-title">{t('WindowBrand.menuTipTitle')}</strong>
      <p>{t('WindowBrand.menuTipBody')}</p>
      <div className="menu-tip-actions">
        <button type="button" className="button ghost" onClick={finishMenuTip}>{t('WindowBrand.menuTipDismiss')}</button>
        <button type="button" className="button primary" onClick={onCollapse}>{t('WindowBrand.menuTipCollapse')}</button>
      </div>
    </div>
  )
}
