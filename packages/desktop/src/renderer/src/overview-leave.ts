import type { TodoItem } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import type { ActionableItem } from './attention'
import { createAgentProfile } from './components/AgentProfiles'
import { conversationSurface } from './components/chat-surface'
import { showTaskFileChange } from './components/task-surface'
import { openTodos } from './components/TodoLineView'
import { openAttentionItem, openConversationTarget, selectTask } from './core-store'
import { coreOf, hostOf } from './hosts'
import type { ChatEdit } from './inspector-file'
import { handOver } from './todo-hand-over'
import {
  closeOverviewChat, setRoutinesOpen, setSchedulesOpen, showBrowserPanel, showConversationChanges, showConversationPlan, showTaskChanges, showTaskPlan,
  useWindow, type WindowState
} from './window-store'

// What to show beside a chat once its own page is in front.
export type BesideChat = { kind: 'plan'; key: string | null } | { kind: 'changes' } | { kind: 'file'; path: string; edit: ChatEdit } | { kind: 'browser' }

// Where the overview leads. Plain data, so a window that shows nothing but the overview can hand it
// to the one that has the other pages.
export type OverviewExit =
  | { to: 'item'; item: ActionableItem }
  | { to: 'chat'; id: string; beside?: BesideChat }
  | { to: 'task'; id: string }
  | { to: 'todos'; taskId: string | null; conversationId: string }
  | { to: 'handOver'; host: HostKey; conversationId: string; groupId: string; item: TodoItem }
  | { to: 'routines' | 'schedules' | 'newAgent'; host: HostKey }

// The one way out of the overview to another page.
export function leaveOverview(exit: OverviewExit): void {
  closeOverviewChat()
  switch (exit.to) {
    case 'item': return openAttentionItem(exit.item)
    case 'chat': return openChat(exit.id, exit.beside)
    case 'task': return selectTask(exit.id)
    case 'todos': return openTodos(exit)
    case 'handOver': return void handOver(exit.host, exit.conversationId, exit.groupId, exit.item)
    case 'routines': return setRoutinesOpen(true, 'routines', exit.host)
    case 'schedules': return setSchedulesOpen(true, exit.host)
    case 'newAgent': return createAgentProfile(exit.host)
  }
}

function openChat(id: string, beside: BesideChat | undefined): void {
  const { conversations, tasks } = coreOf(hostOf(id)).getState()
  const conversation = conversations[id]
  // A team member's chat is shown within its task, as openConversationTarget does.
  const task = conversation?.squadRunId ? undefined
    : Object.values(tasks).find((each) => each.conversationId === id) ?? (conversation?.taskId ? tasks[conversation.taskId] : undefined)
  if (task) selectTask(task.id, 'chat')
  else openConversationTarget(id)
  if (!beside || !conversation) return
  const inTask = task !== undefined || Boolean(conversation.squadRunId)
  switch (beside.kind) {
    case 'plan': return inTask ? showTaskPlan(beside.key) : showConversationPlan(beside.key)
    case 'changes': return inTask ? showTaskChanges() : showConversationChanges()
    case 'file': return task ? showTaskFileChange(task, beside.path, beside.edit) : conversationSurface(conversation).showFileChange(beside.path, beside.edit)
    case 'browser': return showBrowserPanel(id)
  }
}

const BESIDE = ['inspectorOpen', 'conversationInspectorOpen', 'filesPanelOpen', 'terminalPanelOpen', 'browserPanelOpen', 'gitPanelOpen'] as const

export const opensBeside = (next: WindowState, previous: WindowState): boolean => BESIDE.some((panel) => next[panel] && !previous[panel])

// Much in a chat opens a panel beside it (a file it names, a command run in the terminal, a
// delegation's details), which a dialog has no room for: the chat goes to its page, the panel with it.
export function followPanelsOut(id: string): () => void {
  return useWindow.subscribe((next, previous) => {
    if (next.overviewChat?.id === id && previous.overviewChat?.id === id && opensBeside(next, previous)) leaveOverview({ to: 'chat', id })
  })
}
