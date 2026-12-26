import { useState } from 'react'
import { ActivityIndicator, Alert, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { ArrowUp } from 'lucide-react-native'
import type { Conversation } from '@antumi/protocol'
import { AgentPicker, StartOptionsGroup, choiceName, modelText, useReadyAgents, useStartOptions } from '../components/pickers'
import { QuotaWarning, useNow } from '../components/quota'
import { Muted, Screen, confirmTap } from '../components/ui'
import { choiceKey, type AgentChoice } from '../acp-agents'
import { locale, t } from '../i18n'
import { agentName } from '../labels'
import { pop } from '../navigation'
import { startUsage } from '../account-choice'
import { exhaustedText } from '../quota-text'
import { handOff, useSession } from '../session'
import { radius, space, type, useTheme } from '../theme'

// Whether a conversation's agent is the user's to change, as on the computer: saved agents, group
// chat members, helpers and squads keep theirs, and a task's chat goes to another agent with its task.
export function handOffable(conversation: Conversation): boolean {
  return !conversation.taskId && !conversation.profile && !conversation.discussionId && !conversation.helperOf
    && !conversation.squadRunId && !conversation.parentConversationId && !conversation.archivedAt
}

// One that receives only what the user writes cannot be handed what was said.
const takesNoHandoff = (choice: AgentChoice) => choice.instance?.messageOnly === true

// The chat goes on with another agent, in the same folders, handed what was said and the note.
export function HandoffScreen({ id }: { id: string }) {
  const theme = useTheme()
  const conversation = useSession((s) => s.conversations[id])
  const instances = useSession((s) => s.acpAgents)
  const { choices, choice, agent, instance, pick, agentsFailed, retryAgents } = useReadyAgents({
    ...(conversation ? { exclude: choiceKey(conversation.agent, conversation.acpAgent?.id) } : {}), blocked: takesNoHandoff
  })
  const options = useStartOptions(agent, { instance, modelProvider: conversation?.modelProvider, mode: conversation?.chatOptions?.permissionMode })
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const usage = useSession((s) => s.usage)
  const providers = useSession((s) => s.providers)
  const accounts = useSession((s) => s.accounts)
  const now = useNow()
  if (!conversation) return <Screen title={t('handoff')} onBack={() => pop()}><Muted>{t('noConversations')}</Muted></Screen>
  // On a provider the agent's own account is not what it spends; check the provider's plan instead.
  const exhausted = options?.modelProvider
    ? exhaustedText(providers.find((each) => each.id === options.modelProvider)?.planUsage, modelText(options.model), now)
    : agent ? exhaustedText(startUsage(usage, accounts, agent, conversation.agentChoices?.[agent]?.account), modelText(options?.model), now) : null
  const ready = agent !== null && options !== null && !options.loading && !busy
  const go = async (stopRunning: boolean) => {
    if (!agent || !options) return
    confirmTap()
    setBusy(true)
    const done = await handOff(id, { agent, ...(instance ? { acpAgent: instance.id } : {}), note: note.trim(), stopRunning, permissionMode: options.mode, ...options.picked })
    setBusy(false)
    if (done) pop()
  }
  const from = agentName(conversation.agent, conversation.acpAgent, instances)
  const refusing = choices?.filter(takesNoHandoff).map(choiceName) ?? []
  const submit = () => {
    if (!ready || !choice) return
    // A turn under way, or work left in the background, ends with the agent doing it.
    const running = conversation.sessionId !== null && conversation.chat?.turn !== 'idle'
    if (!running) return void go(false)
    Alert.alert(t('handoff'), t('stopAndHandOffConfirm', { from, to: choiceName(choice) }), [
      { text: t('back'), style: 'cancel' },
      { text: t('stopAndHandOff'), style: 'destructive', onPress: () => void go(true) }
    ])
  }
  return (
    <Screen title={t('handoff')} subtitle={conversation.title || undefined} onBack={() => pop()}>
      <View style={[styles.composer, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <TextInput
          style={[type.body, styles.input, { color: theme.text }]}
          placeholder={t('handoffNotePlaceholder')}
          placeholderTextColor={theme.text3}
          value={note}
          onChangeText={setNote}
          multiline
        />
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('handoff')}
            disabled={!ready}
            onPress={submit}
            style={[styles.send, { backgroundColor: ready ? theme.accent : theme.raised }]}
          >
            {busy ? <ActivityIndicator color={theme.accentText} /> : <ArrowUp size={20} color={ready ? theme.accentText : theme.text3} strokeWidth={2.4} />}
          </Pressable>
        </View>
      </View>
      <Muted>{t('handoffHint', { agent: from })}</Muted>
      <AgentPicker title={t('handOffTo')} choices={choices} selected={choice?.key ?? null} onPick={pick} failed={agentsFailed} onRetry={retryAgents} empty={t('noOtherAgents')} blocked={takesNoHandoff} />
      {refusing.length > 0 ? <Muted>{t('acpNoHandoff', { names: refusing.join(locale === 'zh' ? '、' : ', ') })}</Muted> : null}
      {exhausted ? <QuotaWarning text={exhausted} /> : null}
      {agent && options ? <StartOptionsGroup agent={agent} options={options} /> : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  composer: { borderRadius: radius.xl, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.md, paddingTop: space.md, paddingBottom: space.sm, gap: space.sm },
  input: { minHeight: 72, maxHeight: 220, textAlignVertical: 'top', paddingHorizontal: space.xs, paddingVertical: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  send: { width: 36, height: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginLeft: 'auto' }
})
