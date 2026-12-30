import React, { useId } from 'react'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import { MAX_OUTLINED, type ElementSearch as Search } from './useElementSearch'

const arrowClass =
  'p-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

interface ElementSearchProps {
  search: Search
  /** The number of the element that is selected */
  selected: number | undefined
  busy: boolean
  onSelect: (element: number) => void
}

/** Finds elements by what they say. The arrows go through those that are on the screen. */
const ElementSearch: React.FC<ElementSearchProps> = ({ search, selected, busy, onSelect }) => {
  const { t } = useTranslation()
  const id = useId()
  const { text, setText, found, onScreen } = search
  const at = selected === undefined ? -1 : onScreen.indexOf(selected)
  const go = (by: 1 | -1): void => {
    const { length } = onScreen
    if (length === 0 || busy) return
    const from = at === -1 && by === -1 ? 0 : at
    onSelect(onScreen[(from + by + length) % length])
  }
  const hidden = (found?.length ?? 0) - onScreen.length
  return (
    <div role="search" className="flex items-center gap-1.5 flex-wrap">
      <label htmlFor={id} className="text-xs text-neutral-dk">
        {t('phoneRecorder.inspect.search')}
      </label>
      <input
        id={id}
        type="search"
        maxLength={200}
        value={text}
        placeholder={t('phoneRecorder.inspect.searchHint')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          go(e.shiftKey ? -1 : 1)
        }}
        className="w-40 px-2 py-1 border border-neutral-bdr rounded text-xs focus:ring-ruby focus:border-ruby transition-colors"
      />
      {(['previous', 'next'] as const).map((which) => (
        <button
          key={which}
          type="button"
          className={arrowClass}
          aria-label={t(`phoneRecorder.inspect.${which}`)}
          disabled={busy || onScreen.length === 0}
          onClick={() => go(which === 'next' ? 1 : -1)}
        >
          <Icon
            name="chevron-right"
            size={12}
            className={which === 'previous' ? 'block rotate-180' : 'block'}
          />
        </button>
      ))}
      <span role="status" className="text-xs text-neutral-dk">
        {found &&
          [
            t('phoneRecorder.inspect.found', { count: found.length }),
            hidden > 0 && t('phoneRecorder.inspect.notOnScreen', { count: hidden }),
            at !== -1 && t('phoneRecorder.inspect.at', { n: at + 1, count: onScreen.length }),
            onScreen.length > MAX_OUTLINED &&
              t('phoneRecorder.inspect.tooMany', { count: MAX_OUTLINED })
          ]
            .filter(Boolean)
            .join(', ')}
      </span>
    </div>
  )
}

export default ElementSearch
