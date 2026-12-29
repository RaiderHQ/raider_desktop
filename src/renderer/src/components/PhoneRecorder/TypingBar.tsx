import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChosenField, MobileAction } from '@shared/types/mobileScreen'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

interface TypingBarProps {
  field: ChosenField
  busy: boolean
  onAction: (action: MobileAction) => void
}

/** What to do with the field that was clicked: one text for it is one step */
const TypingBar: React.FC<TypingBarProps> = ({ field, busy, onAction }) => {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const label = field.name
    ? t('phoneRecorder.typeInto', { field: field.name })
    : t('phoneRecorder.typeIntoField')
  return (
    <form
      data-testid="phone-typing"
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (text !== '') onAction({ kind: 'type', text })
      }}
    >
      <div className="flex items-center gap-2">
        <input
          autoFocus
          type={field.secret ? 'password' : 'text'}
          autoComplete="off"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          placeholder={label}
          aria-label={label}
          className="flex-1 min-w-0 px-3 py-1 border border-neutral-bdr rounded text-sm focus:ring-ruby focus:border-ruby transition-colors"
        />
        <button type="submit" className={buttonClass} disabled={busy || text === ''}>
          {t('phoneRecorder.type')}
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => onAction({ kind: 'clear' })}
        >
          {t('phoneRecorder.clear')}
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={busy}
          onClick={() => onAction({ kind: 'tapField' })}
        >
          {t('phoneRecorder.tapField')}
        </button>
      </div>
      {field.secret && <p className="text-xs text-neutral-md">{t('phoneRecorder.secret')}</p>}
    </form>
  )
}

export default TypingBar
