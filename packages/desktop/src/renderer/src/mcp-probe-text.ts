import { McpProbeFailure, type McpProbe, type McpProbeCause } from '@antumi/protocol'
import { t } from './i18n'
import { labelValue, parenthesized } from './text-punctuation'

function causeText(cause: McpProbeCause): string {
  switch (cause.kind) {
    case 'unreachable':
      return t('McpSettingsSection.probeUnreachable', { url: cause.url, detail: `${cause.message}${cause.cause === null ? '' : parenthesized(cause.cause)}` })
    case 'http':
      return cause.detail === null ? `HTTP ${cause.status}` : labelValue(`HTTP ${cause.status}`, cause.detail)
    case 'rpc': return cause.message
    case 'closed': return t('McpSettingsSection.probeClosed')
    case 'launch': return t('McpSettingsSection.probeLaunchFailed', { command: cause.command, detail: cause.detail })
    case 'exited': return cause.code === null ? t('McpSettingsSection.probeExitedSignal') : t('McpSettingsSection.probeExited', { code: cause.code })
    case 'timeout': return t('McpSettingsSection.probeTimedOut', { seconds: cause.seconds })
    case 'noPluginTools': return t('McpSettingsSection.probeNoPluginTools')
  }
}

function failureText(failure: McpProbeFailure): string {
  if (failure.stage === null) return causeText(failure.cause)
  if (failure.cause.kind === 'closed') return t('McpSettingsSection.probeClosedDuring', { stage: failure.stage })
  return labelValue(t('McpSettingsSection.probeStageFailed', { stage: failure.stage }), causeText(failure.cause))
}

// Older cores and cached results have only error, which is shown as it came. A structured failure
// is an enhancement, so an unknown future shape falls back to that legacy text too.
export function mcpProbeErrorText(probe: Pick<McpProbe, 'error' | 'failure'>): string {
  const failure = probe.failure === undefined ? null : McpProbeFailure.safeParse(probe.failure)
  return failure?.success ? failureText(failure.data) : probe.error ?? ''
}
