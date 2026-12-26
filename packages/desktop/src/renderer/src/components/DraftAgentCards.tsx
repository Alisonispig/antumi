import type { ReactNode } from 'react'
import { t } from '../i18n'

export type DraftAgentCard = {
  // What tells it from the rest: its kind, or its id for one of the user's own.
  value: string
  name: string
  fullName: string
  // For a name the user wrote, which may be cut to fit the card.
  title?: string
  icon: ReactNode
  recommended: boolean
  // On the card's bottom edge: how much of its quota is used, or the provider it runs on.
  tag: string | null
  level: 'normal' | 'warning' | 'critical'
  note: string | null
  // It cannot start as things are, as `note` says.
  unavailable?: boolean
}

// A new conversation's agents, one square each in a row. Picking one is picking it in the composer's
// route picker: both read the draft's agent.
export function DraftAgentCards({ cards, picked, disabled, onPick }: {
  cards: readonly DraftAgentCard[]
  picked: string | null
  disabled: boolean
  onPick: (value: string) => void
}) {
  return (
    <div className="chat-draft-agents" role="radiogroup" aria-label={t('AgentPicker.chooseAgent')}>
      {cards.map((card) => {
        const note = [card.fullName !== card.name ? card.fullName : null, card.note].filter(Boolean).join(' · ')
        return (
          <button
            key={card.value}
            type="button"
            role="radio"
            aria-checked={picked === card.value}
            aria-label={[card.fullName, card.recommended ? t('AgentPicker.recommended') : null, card.note].filter(Boolean).join(', ')}
            className="chat-draft-agent"
            data-level={card.level}
            data-tooltip={note || undefined}
            disabled={disabled || card.unavailable}
            onClick={() => onPick(card.value)}
          >
            {card.recommended && <span className="agent-recommended">{t('AgentPicker.recommended')}</span>}
            {card.icon}
            <span className="chat-draft-agent-name" title={card.title}>{card.name}</span>
            {card.tag && <span className="chat-draft-agent-tag">{card.tag}</span>}
          </button>
        )
      })}
    </div>
  )
}
