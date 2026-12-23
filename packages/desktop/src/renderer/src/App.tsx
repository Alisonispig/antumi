import { AgentsView } from './components/AgentProfiles'
import { t, useLocale } from './i18n'
import { useEffect } from 'react'
import { selectTask, useCore, useSplitPanes } from './core-store'
import { conversationDraftKey, maximizedUtilityPanel, setSettingsOpen, useWindow } from './window-store'
import { NewTaskDialog } from './components/NewTaskDialog'
import { SettingsPage } from './components/SettingsPage'
import { SourceInboxView } from './components/SourceInboxView'
import { InboxEntry } from './components/InboxEntry'
import { SourceLoginDialog } from './components/SourceLoginDialog'
import { ProjectTrustDialog } from './components/ProjectTrustDialog'
import { TaskDetail } from './components/TaskDetail'
import { TaskBoard } from './components/TaskBoard'
import { SquadsEntry } from './components/Squads'
import { SidebarTasks } from './components/SidebarTasks'
import { TaskChat } from './components/TaskChat'
import { ConversationList } from './components/ConversationList'
import { Sidebar } from './components/Sidebar'
import { TitleBar } from './components/TitleBar'
import { canShowPet, compactTitleBar } from './desktop-bridge'
import { COLLAPSED_NAVIGATION_WIDTH } from './sidebar-width'
import { ConversationView } from './components/ConversationView'
import { ConversationSplit } from './components/ConversationSplit'
import { ConversationDraft } from './components/ConversationDraft'
import { EnvironmentNotice } from './components/EnvironmentNotice'
import { BackendLocationNotice } from './components/BackendLocationNotice'
import { StaleDaemonNotice } from './components/StaleDaemonNotice'
import { BackendLocationOverlay } from './components/BackendLocationOverlay'
import { StatusBar } from './components/StatusBar'
import { UtilityPanelDock } from './components/UtilityPanelDock'
import { isPluginPanel } from './utility-panel-order'
import { SearchPalette } from './components/SearchPalette'
import { WorktreeManager } from './components/WorktreeManager'
import { RoutinesView } from './components/RoutinesView'
import { RoutinesEntry } from './components/RoutinesEntry'
import { PluginPageEntries } from './components/PluginPageEntries'
import { PluginPageStack } from './components/PluginPageStack'
import { DiscussionView } from './components/DiscussionView'
import { DiscussionDraft } from './components/DiscussionDraft'
import { SaveDiscussionPresetDialog } from './components/SaveDiscussionPresetDialog'
import { BackendLocationMenu } from './components/BackendLocationMenu'
import { OverviewEntry } from './components/OverviewEntry'
import { OverviewView } from './components/OverviewView'
import { GuideView } from './components/GuideView'
import { SetupGuide } from './components/SetupGuide'
import { useFirstRunSetup } from './setup-controller'
import { WindowBrand } from './components/WindowBrand'
import { ErrorToast } from './components/ErrorToast'
import { FeatureTour } from './components/FeatureTour'
import { PluginCommandNotice } from './components/PluginCommandNotice'
import { TaskLaunchDialog } from './components/TaskLaunchDialog'
import { useHostPreferences } from './host-preferences'
import { usePreferences } from './preferences'
import { usePortPolling } from './port-state'
import { useUpdateFeed } from './update-state'
import { useMaintenancePolling } from './maintenance-updates'
import { ReleaseNotesDialog } from './components/ReleaseNotesDialog'
import { useBackendLocationFeed } from './backend-location-state'
import { useStaleDaemonFeed } from './stale-daemon-state'
import { AppPet } from './components/AppPet'
import { AppDanmaku } from './components/AppDanmaku'
import { closesSettings, modalOverlayOpen, recordingPanelShortcut, usePanelShortcuts } from './panel-shortcuts'

// Esc goes from a task's details back to the board (its chat stays, as any chat does), unless it is
// meant for what has the focus: typing, a terminal, or a menu or dialog, which close first.
function leavesTask(event: KeyboardEvent): boolean {
  const s = useWindow.getState()
  const w = useWindow.getState()
  if (event.defaultPrevented || s.section !== 'tasks' || s.selectedId === null || s.view === 'chat') return false
  if (s.settingsOpen || w.newTaskOpen || w.taskLaunchId || s.worktreesOpen || s.routinesOpen || s.overviewOpen || s.inboxOpen) return false
  const typing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], .xterm, [role="menu"], dialog')
  return !typing && !modalOverlayOpen()
}

export function App() {
  usePanelShortcuts()
  useLocale((state) => state.language)
  // projectName reads them outside React, as t reads the language.
  useHostPreferences((state) => state.projectNames)
  usePortPolling()
  useUpdateFeed()
  useMaintenancePolling()
  useBackendLocationFeed()
  useStaleDaemonFeed()
  const selectedId = useWindow((s) => s.selectedId)
  const section = useWindow((s) => s.section)
  const selectedConversationId = useWindow((s) => s.selectedConversationId)
  const splitPanes = useSplitPanes()
  const conversationDraft = useWindow((s) => s.conversationDraft)
  const conversationDraftFrom = useWindow((s) => s.conversationDraftFrom)
  const draftProfileId = useWindow((s) => s.draftProfileId)
  const productHelpDraft = useWindow((s) => s.conversationDraftCarry?.productHelp === true)
  const selectedDiscussionId = useWindow((s) => s.selectedDiscussionId)
  const pluginPage = useWindow((s) => s.pluginPage)
  const draftMode = useWindow((s) => s.conversationDraftMode)
  const discussionDraftFrom = useWindow((s) => s.discussionDraftFrom)
  const discussionDraftPreset = useWindow((s) => s.discussionDraftPreset)
  const saveDiscussionPresetTarget = useWindow((s) => s.saveDiscussionPresetTarget)
  const view = useWindow((s) => s.view)
  const error = useWindow((s) => s.error)
  const newTaskOpen = useWindow((s) => s.newTaskOpen)
  const taskLaunchId = useWindow((s) => s.taskLaunchId)
  const settingsOpen = useWindow((s) => s.settingsOpen)
  const gitPanelOpen = useWindow((s) => s.gitPanelOpen)
  const worktreesOpen = useWindow((s) => s.worktreesOpen)
  const routinesOpen = useWindow((s) => s.routinesOpen)
  const overviewOpen = useWindow((s) => s.overviewOpen)
  const guideOpen = useWindow((s) => s.guideOpen)
  useFirstRunSetup()
  const inboxOpen = useWindow((s) => s.inboxOpen)
  const loginOpen = useCore((s) => s.login !== null)
  const terminalPanelOpen = useWindow((s) => s.terminalPanelOpen)
  const browserPanelOpen = useWindow((s) => s.browserPanelOpen)
  const portsPanelOpen = useWindow((s) => s.portsPanelOpen)
  const filesPanelOpen = useWindow((s) => s.filesPanelOpen)
  const search = useWindow((s) => s.search)
  const utilityPanelOrder = useWindow((s) => s.utilityPanelOrder)
  const menuCollapsed = usePreferences((s) => s.sidebarMenuCollapsed)
  const maximizedUtility = useWindow(maximizedUtilityPanel)

  // With the menu collapsed to icons, the title bar, the icons and the status bar frame the pages,
  // which sit on a card below the title bar.
  const framed = menuCollapsed && !settingsOpen && !maximizedUtility
  useEffect(() => { compactTitleBar(framed) }, [framed])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || recordingPanelShortcut()) return
      if (event.key === 'Escape' && closesSettings(event)) {
        setSettingsOpen(false)
      } else if (event.key === 'Escape' && leavesTask(event)) {
        selectTask(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Files dragged anywhere but a drop target are swallowed here rather than opened by the window.
  useEffect(() => {
    const swallow = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault()
      }
    }
    window.addEventListener('dragover', swallow)
    window.addEventListener('drop', swallow)
    return () => {
      window.removeEventListener('dragover', swallow)
      window.removeEventListener('drop', swallow)
    }
  }, [])

  return (
    <div className="app" data-framed={framed || undefined} style={{ '--sidebar-navigation-width': `${menuCollapsed ? COLLAPSED_NAVIGATION_WIDTH : 0}px` }}>
      <main className="workspace" data-utility-maximized={maximizedUtility}>
        {settingsOpen ? (
          <SettingsPage />
        ) : (
          <>
            <Sidebar>
              {!menuCollapsed && <>
                <BackendLocationMenu />
                <OverviewEntry />
                <InboxEntry />
                <RoutinesEntry />
                <PluginPageEntries />
                <SquadsEntry />
              </>}
              <EnvironmentNotice />
              <BackendLocationNotice />
              <StaleDaemonNotice />
              {!menuCollapsed && <SidebarTasks />}
              <ConversationList />
            </Sidebar>
            {overviewOpen ? (
              guideOpen ? <GuideView /> : <OverviewView />
            ) : inboxOpen ? (
              <SourceInboxView />
            ) : worktreesOpen ? (
              <WorktreeManager />
            ) : routinesOpen ? (
              <RoutinesView />
            ) : section === 'squads' ? (
              <AgentsView />
            ) : section === 'plugin' ? (
              // Drawn by PluginPageStack below, which keeps it loaded across these switches.
              pluginPage ? null :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAConversation')}</div></section>
            ) : section === 'discussions' ? (
              selectedDiscussionId ? <DiscussionView key={selectedDiscussionId} id={selectedDiscussionId} /> :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAGroupChat')}</div></section>
            ) : section === 'conversations' ? (
              splitPanes && selectedConversationId ? <ConversationSplit panes={splitPanes} active={selectedConversationId} /> :
              selectedConversationId ? <ConversationView key={selectedConversationId} id={selectedConversationId} /> :
                conversationDraft && draftMode === 'group' ? (
                  <DiscussionDraft
                    key={discussionDraftFrom ? `from:${discussionDraftFrom.discussion.id}` : discussionDraftPreset ? `preset:${discussionDraftPreset.key}` : 'blank'}
                    from={discussionDraftFrom?.discussion ?? null}
                    preset={discussionDraftPreset?.preset ?? null}
                  />
                ) :
                conversationDraft ? <ConversationDraft key={productHelpDraft ? 'antumi-help' : conversationDraftKey(draftProfileId, conversationDraftFrom)} /> :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAConversation')}</div></section>
            ) : selectedId && view === 'chat' ? (
              <TaskChat key={selectedId} taskId={selectedId} />
            ) : selectedId ? (
              <TaskDetail key={selectedId} taskId={selectedId} />
            ) : (
              <TaskBoard />
            )}
          </>
        )}
        <PluginPageStack open={!settingsOpen && !overviewOpen && !inboxOpen && !worktreesOpen && !routinesOpen && section === 'plugin' ? pluginPage : null} />
        {(portsPanelOpen || browserPanelOpen || terminalPanelOpen || filesPanelOpen || gitPanelOpen || utilityPanelOrder.some(isPluginPanel)) && (
          <UtilityPanelDock
            open={{ browser: browserPanelOpen, terminal: terminalPanelOpen, ports: portsPanelOpen, files: filesPanelOpen, git: gitPanelOpen }}
            maximized={maximizedUtility}
            order={utilityPanelOrder}
          />
        )}
      </main>
      <SetupGuide />
      <ReleaseNotesDialog />
      {/* After the workspace: where drag regions overlap, the later one wins, and the sidebar and
          pane headers under it are drag regions. */}
      {framed && <TitleBar />}
      {!settingsOpen && !maximizedUtility && <WindowBrand />}
      <StatusBar panelsInTitleBar={framed} />
      {search && <SearchPalette initial={search} />}
      {newTaskOpen && <NewTaskDialog />}
      {taskLaunchId && <TaskLaunchDialog key={taskLaunchId} taskId={taskLaunchId} />}
      {saveDiscussionPresetTarget && <SaveDiscussionPresetDialog key={saveDiscussionPresetTarget.id} discussion={saveDiscussionPresetTarget} />}
      {loginOpen && <SourceLoginDialog />}
      <ProjectTrustDialog />
      {error && !newTaskOpen && !taskLaunchId && !saveDiscussionPresetTarget && <ErrorToast message={error} />}
      <PluginCommandNotice />
      <BackendLocationOverlay />
      <FeatureTour />
      {canShowPet() && <AppPet />}
      <AppDanmaku />
    </div>
  )
}
