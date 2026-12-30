import React, { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { canUse, type InspectOption } from '@shared/types/inspect'
import type { MobileScreen, UsePurpose } from '@shared/types/mobileScreen'
import type { Inspector } from './useInspector'

export const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

const RATING_CLASS = {
  reliable: 'bg-status-ok-bg text-status-ok',
  mayChange: 'bg-neutral-lt text-neutral-dk',
  fragile: 'bg-status-err-bg text-status-err',
  cannot: 'bg-neutral-lt text-neutral-md'
}

interface InspectPanelProps {
  screen: MobileScreen
  inspector: Inspector
  busy: boolean
  /** A step waits for another element; `text` when it compares what that says */
  forStep: 'any' | 'text' | null
  onUse: (purpose: UsePurpose) => void
  children?: React.ReactNode
}

/** What the selected element is, how a test finds it, and what can be done with it */
const InspectPanel: React.FC<InspectPanelProps> = ({
  screen,
  inspector,
  busy,
  forStep,
  onUse,
  children
}) => {
  const { t } = useTranslation()
  const say = (key: string, values?: Record<string, unknown>): string =>
    t(`phoneRecorder.inspect.${key}`, values)
  const { selected, chosen, findsOf, noneLeft } = inspector
  if (!selected) {
    return (
      <section aria-label={say('panel')} data-testid="inspect-panel">
        {screen.elements.length > 0 && (
          <p className="text-xs text-neutral-dk">{say('nothingSelected')}</p>
        )}
      </section>
    )
  }
  const { name, text, kind, enabled, visible, field, options, webView } = selected
  const finds = chosen >= 0 ? findsOf(chosen) : null
  const isUsable = finds !== null && canUse(finds)
  const isElsewhere = forStep === 'text' && finds?.what === 'sameBox'
  const isReliable = options.some((option, i) => option.rating !== 'fragile' && canUse(findsOf(i)))
  const about = [
    say(`kind.${kind}`),
    enabled !== null && say(enabled ? 'enabled' : 'disabled'),
    text === null ? say('hidden') : text !== '' && say('text', { text }),
    !visible && say('notVisible')
  ].filter(Boolean)
  return (
    <section
      aria-label={say('panel')}
      data-testid="inspect-panel"
      className="flex flex-col gap-3 text-neutral-dark"
    >
      <div aria-live="polite" className="space-y-1">
        <h3 className="text-sm font-semibold break-words">
          {name === null ? say('hidden') : name || say('noName')}
        </h3>
        <p data-testid="inspect-about" className="text-xs text-neutral-dk break-words">
          {about.join(' · ')}
        </p>
      </div>
      <div>
        <button
          type="button"
          className={buttonClass}
          disabled={busy || !selected.hasAround}
          onClick={() => inspector.select({ around: selected.element })}
        >
          {say('around')}
        </button>
      </div>
      {webView ? (
        <p className="text-xs text-neutral-dk">{say('webView')}</p>
      ) : (
        <>
          <Options inspector={inspector} options={options} busy={busy} say={say} />
          {noneLeft && (
            <p role="alert" className="text-xs text-status-err">
              {say('noneLeft')}
            </p>
          )}
          {!isReliable && !noneLeft && (
            <p className="text-xs text-neutral-dk">{say('onlyFragile')}</p>
          )}
          {isElsewhere && <p className="text-xs text-neutral-dk">{say('notForCheck')}</p>}
          <div className="flex flex-wrap gap-2">
            {forStep ? (
              <button
                type="button"
                className={buttonClass}
                disabled={busy || !isUsable || !visible || isElsewhere}
                onClick={() => onUse('repick')}
              >
                {say('useForStep')}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy || !isUsable || !visible}
                  onClick={() => onUse('tap')}
                >
                  {say(field ? 'type' : 'tap')}
                </button>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy || !isUsable || !visible}
                  onClick={() => onUse('check')}
                >
                  {say('check')}
                </button>
              </>
            )}
            <button
              type="button"
              className={buttonClass}
              disabled={busy || !isUsable}
              onClick={() => onUse('copy')}
            >
              {say('copy')}
            </button>
          </div>
        </>
      )}
      {children}
    </section>
  )
}

interface OptionsProps {
  inspector: Inspector
  options: InspectOption[]
  busy: boolean
  say: (key: string, values?: Record<string, unknown>) => string
}

const Options: React.FC<OptionsProps> = ({ inspector, options, busy, say }) => {
  const group = useId()
  const { chosen, findsOf, stateOf, choose, askAll } = inspector
  return (
    <fieldset className="space-y-2 min-w-0">
      <legend className="text-xs font-semibold uppercase tracking-wider text-neutral-dk mb-1">
        {say('options')}
      </legend>
      {options.map(({ way, rating, value, type }, i) => {
        const finds = findsOf(i)
        const isUsable = canUse(finds)
        const shown = isUsable ? rating : 'cannot'
        const id = `${group}-${i}`
        return (
          <div key={i} data-testid="inspect-option" className="flex items-start gap-2">
            <input
              type="radio"
              id={id}
              name={group}
              checked={i === chosen}
              // The one that was chosen can turn out not to work: it stays, to be left again
              disabled={busy || (!isUsable && i !== chosen)}
              aria-describedby={`${id}-more`}
              onChange={() => choose(i)}
              className="mt-0.5 accent-ruby"
            />
            <div className="flex-1 min-w-0">
              <div className="flex items-start gap-2">
                <label htmlFor={id} className="flex-1 min-w-0 text-xs">
                  <span className="font-medium">{say(`way.${way}`)}</span>{' '}
                  <span
                    className={`break-all ${way === 'place' ? 'line-clamp-2' : ''}`}
                    title={way === 'place' ? value : undefined}
                  >
                    {way === 'text' || way === 'typedText' ? `"${value}"` : value}
                    {type && ` (${type})`}
                  </span>
                </label>
                <span
                  className={`shrink-0 text-xs px-1.5 rounded font-medium ${RATING_CLASS[shown]}`}
                >
                  {say(`rating.${shown}`)}
                </span>
              </div>
              <p id={`${id}-more`} className="text-xs text-neutral-md">
                {say(`finds.${finds.what}`, { count: finds.count })}. {say(stateOf(i))}.
                {isUsable && ` ${say(`why.${way}`)}`}
              </p>
            </div>
          </div>
        )
      })}
      <button
        type="button"
        className={buttonClass}
        disabled={busy || options.every((_option, i) => stateOf(i) !== 'notAsked')}
        onClick={askAll}
      >
        {say('askAll')}
      </button>
    </fieldset>
  )
}

export default InspectPanel
