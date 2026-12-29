import { useEffect } from 'react'
import { useCore, useHostKey } from './core-store'
import { useWindow } from './window-store'
import { setPreference, usePreferences } from './preferences'
import { initialSetupStatus, type SetupProgress } from './setup-progress'
import { coreOf } from './hosts'

export function updateSetup(change: Partial<SetupProgress>): void {
  setPreference('setup', { ...usePreferences.getState().setup, ...change })
}

export function openSetup(): void {
  useWindow.setState({ guideOpen: false })
  setPreference('firstThingsHidden', false)
  const previous = usePreferences.getState().setup
  updateSetup({ status: 'active', ...(previous.status === 'complete' ? { sessionChoice: 'pending', confirmed: null } : {}) })
}

export function useFirstRunSetup(): void {
  const host = useHostKey()
  const connected = useCore((state) => state.connection === 'connected')
  const environment = useCore((state) => state.environment)
  useEffect(() => {
    const { setup, guideSeen } = usePreferences.getState()
    if (!connected || !environment || setup.status !== 'new') return
    const state = coreOf(host).getState()
    const hasWork = Object.keys(state.tasks).length > 0 || Object.keys(state.conversations).length > 0
    updateSetup({ status: initialSetupStatus(guideSeen, hasWork) })
    setPreference('guideSeen', true)
  }, [connected, environment, host])
}
