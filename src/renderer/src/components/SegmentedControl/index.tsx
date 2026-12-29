import React, { useId, useRef } from 'react'
import Tooltip from '@components/Tooltip'

interface SegmentedControlProps<T extends string> {
  label: string
  options: Array<{ value: T; label: string }>
  /** Null when nothing is chosen yet */
  value: T | null
  onChange: (value: T) => void
  testId?: string
  /** Plain-language help, shown on hover and focus of the group */
  tooltip: string
}

/** One choice out of a few, all in view; arrow keys, Home and End move it, as in a radio group. */
function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  testId,
  tooltip
}: SegmentedControlProps<T>): React.ReactElement {
  const labelId = useId()
  const buttons = useRef<(HTMLButtonElement | null)[]>([])

  const handleKeyDown = (event: React.KeyboardEvent, index: number): void => {
    const last = options.length - 1
    const targets: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last
    }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    onChange(options[target].value)
    buttons.current[target]?.focus()
  }

  return (
    <div>
      <span
        id={labelId}
        className="block mb-1 text-xs font-semibold uppercase tracking-wider text-neutral-dk"
      >
        {label}
      </span>
      <Tooltip content={tooltip} position="bottom">
        <div
          role="radiogroup"
          aria-labelledby={labelId}
          data-testid={testId}
          className="inline-flex rounded-md border border-neutral-bdr bg-white p-1 gap-1"
        >
          {options.map((option, index) => {
            const selected = option.value === value
            return (
              <button
                key={option.value}
                ref={(el) => {
                  buttons.current[index] = el
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected || (value === null && index === 0) ? 0 : -1}
                onClick={() => onChange(option.value)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={`px-4 py-2 text-sm rounded transition-colors focus:outline-none focus:ring-2 focus:ring-ruby ${
                  selected ? 'bg-ruby text-white' : 'text-neutral-dk hover:bg-neutral-bdr/40'
                }`}
              >
                {option.label}
              </button>
            )
          })}
        </div>
      </Tooltip>
    </div>
  )
}

export default SegmentedControl
