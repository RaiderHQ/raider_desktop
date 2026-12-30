import React, { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import { isAdvancedOpen, rememberAdvanced } from '@foundation/advancedInspect'
import type { RawAttribute, TreeRow } from '@shared/types/inspect'
import type { MobileScreen } from '@shared/types/mobileScreen'
import ElementTree from './ElementTree'

interface InspectAdvancedProps {
  screen: MobileScreen
  /** The number of the element that is selected */
  selected: number | undefined
  busy: boolean
  onSelect: (element: number) => void
  onCopy: (text: string, said: string) => void
}

const NO_ROWS: TreeRow[] = []

/** For people who write code: every element of the screen, and what the phone reports of one */
const InspectAdvanced: React.FC<InspectAdvancedProps> = ({
  screen,
  selected,
  busy,
  onSelect,
  onCopy
}) => {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(isAdvancedOpen)
  const { revision, elements } = screen
  const [tree, setTree] = useState<{ revision: number; rows: TreeRow[] } | null>(null)
  const [own, setOwn] = useState<{ of: string; attributes: RawAttribute[] } | null>(null)
  const selectedNow = `${revision} ${selected}`

  // Neither is asked for while this is closed: most people never open it
  useEffect((): (() => void) | void => {
    if (!open) return
    let isOld = false
    window.api
      .getPhoneTree(revision)
      .then((rows) => !isOld && setTree({ revision, rows }))
      .catch((error: unknown) => console.error('Reading the element tree failed:', error))
    return () => {
      isOld = true
    }
  }, [open, revision])
  useEffect((): (() => void) | void => {
    if (!open || selected === undefined) return
    let isOld = false
    window.api
      .getPhoneAttributes(revision, selected)
      .then((attributes) => !isOld && setOwn({ of: selectedNow, attributes }))
      .catch((error: unknown) => console.error('Reading the attributes failed:', error))
    return () => {
      isOld = true
    }
  }, [open, revision, selected])

  const rows = tree?.revision === revision ? tree.rows : NO_ROWS
  const attributes = selected !== undefined && own?.of === selectedNow ? own.attributes : null
  const say = (key: string, values?: Record<string, string>): string =>
    t(`phoneRecorder.inspect.${key}`, values)
  return (
    <div className="border-t border-neutral-bdr pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className="flex items-center gap-1 text-xs font-medium text-neutral-dk hover:text-neutral-dark"
        onClick={() => {
          setOpen(!open)
          rememberAdvanced(!open)
        }}
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
        {say('advanced')}
      </button>
      {open && (
        <div id={id} className="mt-2 space-y-3">
          <ElementTree
            rows={rows}
            visible={(element) => elements[element]?.visible ?? false}
            selected={selected}
            busy={busy}
            onSelect={onSelect}
          />
          {attributes ? (
            <table className="w-full table-fixed text-xs text-neutral-dark">
              <caption className="text-left font-semibold text-neutral-dk mb-1">
                {say('attributes')}
              </caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">{say('attributeName')}</th>
                  <th scope="col">{say('attributeValue')}</th>
                </tr>
              </thead>
              <tbody>
                {attributes.map(({ name, value }) => (
                  <tr key={name} className="border-t border-neutral-bdr align-top">
                    <th scope="row" className="w-2/5 py-1 pr-2 text-left font-medium break-words">
                      {name}
                    </th>
                    <td className="py-1">
                      <div className="flex items-start gap-1">
                        <span
                          className={`flex-1 min-w-0 whitespace-pre-wrap break-words ${value === null ? 'italic text-neutral-md' : ''}`}
                        >
                          {value ?? say('hidden')}
                        </span>
                        {value !== null && value !== '' && (
                          <button
                            type="button"
                            aria-label={say('copyValue', { name })}
                            className="shrink-0 p-0.5 text-neutral-md hover:text-neutral-dark"
                            onClick={() => onCopy(value, say('valueCopied'))}
                          >
                            <Icon name="copy" size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            selected === undefined && (
              <p className="text-xs text-neutral-md">{say('selectForAttributes')}</p>
            )
          )}
        </div>
      )}
    </div>
  )
}

export default InspectAdvanced
