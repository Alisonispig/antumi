import { create } from 'zustand'
import type { AgentKind, ConversationConfiguration, Discussion, DiscussionFormat, DiscussionPreset, SourceTaskDraft, SquadPlanRef, TaskSource } from '@antumi/protocol'
import type { SearchCategory } from './search-palette'

export type OverviewFilter = null | 'mine' | 'todos' | 'running' | 'next' | 'unread'
export type OverviewPane = 'now' | 'stats'

// What this window shows and how it is laid out, one for the window however many cores it talks to.
// What a core says is in core-store: a field belongs there if a second core would bring another one.
export type WindowState = {
  // Whether the new-conversation page starts one agent or a group chat.
  conversationDraftMode: DraftMode
  // What the page carries over when it switches between one agent and a group: what was written,
  // the projects, and the agent picked. A new object each time, so each switch applies.
  conversationDraftCarry: DraftCarry | null
  // The projects the new-conversation page was last asked to start with; a new object each time, so
  // asking again applies again.
  conversationDraftProjects: { paths: readonly string[] } | null
  // The inbox issue the new conversation is to look into; null for an ordinary one.
  conversationDraftIssue: DraftIssue | null
  // A fresh settings snapshot; its key also keeps this composer's input separate from other drafts.
  conversationDraftFrom: { key: string; title: string; configuration: ConversationConfiguration } | null
  // The saved agent the page starts with; null for none.
  draftProfileId: string | null
  // The group a new group chat copies, if any: a new object each time, so the page starts over.
  discussionDraftFrom: { discussion: Discussion } | null
  // The saved preset a new group chat starts from, if any: a new object each time, so the page starts over.
  discussionDraftPreset: { key: string; preset: DiscussionPreset } | null
  newTaskOpen: boolean
  // What the new task dialog starts from when it opens on a task already begun, as the board's quick add hands over.
  newTaskDraft: NewTaskDraft | null
  taskLaunchId: string | null
  squadLaunch: boolean
  squadPlan: SquadPlanRef | null
  // What the overview shows: the work now, or the stats of the days before.
  overviewView: OverviewPane
  overviewFilter: OverviewFilter
  overviewScroll: number
  // The ⌘K search, open on this category; null while closed.
  search: SearchCategory | null
  // The agent whose usage card to open, asked from outside the status bar (a quota notification);
  // the status bar clears it once open.
  usageCardAgent: AgentKind | null
  // The existing group chat currently open in the Save as Config modal; null when closed.
  saveDiscussionPresetTarget: Discussion | null
  // The last failure to tell the user of, from whatever core: the window has one place to say it.
  error: string | null
}

export const useWindow = create<WindowState>()(() => ({
  conversationDraftMode: 'single',
  conversationDraftCarry: null,
  conversationDraftProjects: null,
  conversationDraftIssue: null,
  conversationDraftFrom: null,
  draftProfileId: null,
  discussionDraftFrom: null,
  discussionDraftPreset: null,
  newTaskOpen: false,
  newTaskDraft: null,
  taskLaunchId: null,
  squadLaunch: false,
  squadPlan: null,
  overviewView: 'now',
  overviewFilter: null,
  overviewScroll: 0,
  search: null,
  usageCardAgent: null,
  saveDiscussionPresetTarget: null,
  error: null
}))

// An issue as the new-conversation page shows it: which inbox it is in, and what to call it.
export type DraftIssue = { provider: string; instance: string; key: string; title: string; url: string; source: string }

export type DraftMode = 'single' | 'group'
// format: the group chat format the page is to start set to, where one is asked for.
export type DraftCarry = { text: string; projects: readonly string[]; agent: AgentKind | null; modelProvider?: string | null; model: string | null; format?: DiscussionFormat; productHelp?: true }

// The new page switching between one agent and a group chat, taking along what was written.
export function switchDraftMode(mode: DraftMode, carry: DraftCarry): void {
  useWindow.setState({ conversationDraftMode: mode, conversationDraftCarry: { ...carry, projects: [...carry.projects] }, discussionDraftFrom: null, discussionDraftPreset: null })
}

export function conversationDraftKey(draftProfileId: string | null, from: WindowState['conversationDraftFrom']): string {
  return from ? `${from.key}:${draftProfileId ?? ''}` : draftProfileId ?? 'blank'
}

export type NewTaskDraft = { title: string; details?: string; repos: readonly string[]; agent: AgentKind | null; squadId?: string | null; profileId?: string | null; sourceDraft?: { conversationId: string; source: TaskSource; draft: SourceTaskDraft } }

export function setNewTaskOpen(open: boolean, draft: NewTaskDraft | null = null): void {
  useWindow.setState({ newTaskOpen: open, newTaskDraft: open ? draft : null })
}

export function openSearch(category: SearchCategory = 'all'): void {
  useWindow.setState({ search: category })
}

export function closeSearch(): void {
  useWindow.setState({ search: null })
}

export function setOverviewView(view: OverviewPane): void {
  useWindow.setState({ overviewView: view, overviewScroll: 0 })
}

export function setOverviewFilter(filter: OverviewFilter): void {
  useWindow.setState({ overviewFilter: filter, overviewScroll: 0 })
}

export function setOverviewScroll(scroll: number): void {
  useWindow.setState({ overviewScroll: scroll })
}

export function openSaveDiscussionPreset(discussion: Discussion): void {
  useWindow.setState({ saveDiscussionPresetTarget: discussion })
}

export function closeSaveDiscussionPreset(): void {
  useWindow.setState({ saveDiscussionPresetTarget: null })
}

export function openUsageCard(agent: AgentKind | null): void {
  useWindow.setState({ usageCardAgent: agent })
}

export function showError(message: string): void {
  useWindow.setState({ error: message })
}

export function dismissError(): void {
  useWindow.setState({ error: null })
}
