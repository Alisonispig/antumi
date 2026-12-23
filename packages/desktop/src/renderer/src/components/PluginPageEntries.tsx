import { useCore, usePluginPagesSupported, useHostKey } from '../core-store'
import { openPluginPage, useWindow } from '../window-store'
import { useLocale } from '../i18n'
import { availablePluginPages, pluginPageLabel } from '../plugin-pages'
import { PluginIconMark } from './PluginIconMark'

// One entry per page of each enabled plugin, beside the routines and agents.
export function PluginPageEntries() {
  const host = useHostKey()
  const supported = usePluginPagesSupported()
  const plugins = useCore((s) => s.plugins)
  const open = useWindow((s) => s.section === 'plugin' && !s.settingsOpen && !s.overviewOpen && !s.inboxOpen && !s.worktreesOpen && !s.routinesOpen && s.pluginPage?.host === host ? s.pluginPage : null)
  const language = useLocale((s) => s.language)
  if (!supported) return null
  return <>{availablePluginPages(plugins).map((entry) => {
    const label = pluginPageLabel(entry.info, language)
    return <button key={`${entry.plugin}/${entry.page}`} type="button" className="inbox-entry sidebar-plugin-page" aria-current={open?.plugin === entry.plugin && open.page === entry.page} aria-label={label} title={label} onClick={() => openPluginPage(host, entry.plugin, entry.page)}>
      <PluginIconMark icon={entry.info.icon} />
      <span className="sidebar-navigation-label">{label}</span>
    </button>
  })}</>
}
