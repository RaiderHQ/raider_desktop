import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TreeRow } from '@shared/types/inspect'

const ROW_PX = 24
const HEIGHT_PX = 288
// Drawn above and below what can be seen, so that scrolling shows no gaps
const EXTRA_ROWS = 10
const INDENT_PX = 8
// Apps put dozens of elements around each other: further in would leave no room for the words
const MAX_INDENT = 16

/** What an element's row needs to know about those around it */
interface Family {
  parent: number
  hasChildren: boolean
  size: number
  position: number
}

function familiesOf(rows: TreeRow[]): Family[] {
  const families: Family[] = []
  // The last element on each level, on the way to the current one
  const open: number[] = []
  const siblings = new Map<number, number>()
  rows.forEach(({ depth }, i) => {
    open.length = depth
    const parent = open[depth - 1] ?? -1
    open.push(i)
    const position = (siblings.get(parent) ?? 0) + 1
    siblings.set(parent, position)
    families.push({ parent, hasChildren: false, size: 0, position })
    if (parent !== -1) families[parent].hasChildren = true
  })
  for (const family of families) family.size = siblings.get(family.parent) ?? 1
  return families
}

interface ElementTreeProps {
  rows: TreeRow[]
  visible: (element: number) => boolean
  selected: number | undefined
  busy: boolean
  onSelect: (element: number) => void
}

/** All elements of the screen as a tree. Only the rows in view are drawn: there can be thousands. */
const ElementTree: React.FC<ElementTreeProps> = ({ rows, visible, selected, busy, onSelect }) => {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set())
  const [active, setActive] = useState(selected ?? 0)
  const [top, setTop] = useState(0)
  const families = useMemo(() => familiesOf(rows), [rows])

  // Another screen has other elements under these numbers
  useEffect(() => setClosed(new Set()), [rows])

  const shown = useMemo(() => {
    const list: number[] = []
    let hiddenBelow = Infinity
    rows.forEach(({ depth }, i) => {
      if (depth > hiddenBelow) return
      hiddenBelow = closed.has(i) ? depth : Infinity
      list.push(i)
    })
    return list
  }, [rows, closed])

  const scrollTo = (at: number): void => {
    if (!box.current || at < 0) return
    const from = box.current.scrollTop
    const y = at * ROW_PX
    if (y < from) box.current.scrollTop = y
    else if (y + ROW_PX > from + HEIGHT_PX) box.current.scrollTop = y + ROW_PX - HEIGHT_PX
  }

  // What is selected on the picture is opened and shown here
  useEffect(() => {
    if (selected === undefined || !families[selected]) return
    setActive(selected)
    setClosed((now) => {
      const around: number[] = []
      for (let at = families[selected].parent; at !== -1; at = families[at].parent) around.push(at)
      if (!around.some((element) => now.has(element))) return now
      return new Set([...now].filter((element) => !around.includes(element)))
    })
  }, [selected, families])
  useEffect(() => scrollTo(shown.indexOf(active)), [active, shown])

  const toggle = (element: number, isOpen: boolean): void =>
    setClosed((now) => {
      const next = new Set(now)
      if (isOpen) next.delete(element)
      else next.add(element)
      return next
    })

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const at = Math.max(shown.indexOf(active), 0)
    const { parent = -1, hasChildren = false } = families[active] ?? {}
    const isOpen = hasChildren && !closed.has(active)
    const go = (to: number): void => setActive(shown[Math.min(Math.max(to, 0), shown.length - 1)])
    const page = Math.floor(HEIGHT_PX / ROW_PX) - 1
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      PageDown: () => go(at + page),
      PageUp: () => go(at - page),
      Home: () => go(0),
      End: () => go(shown.length - 1),
      ArrowRight: () => {
        if (hasChildren && !isOpen) toggle(active, true)
        else if (isOpen) go(at + 1)
      },
      ArrowLeft: () => {
        if (isOpen) toggle(active, false)
        else if (parent !== -1) setActive(parent)
      },
      Enter: () => onSelect(active),
      ' ': () => onSelect(active)
    }
    const press = keys[e.key]
    if (!press || shown.length === 0) return
    e.preventDefault()
    press()
  }

  const first = Math.max(Math.floor(top / ROW_PX) - EXTRA_ROWS, 0)
  const last = Math.ceil((top + HEIGHT_PX) / ROW_PX) + EXTRA_ROWS
  const drawn = shown.slice(first, last).map((element, i) => ({ element, at: first + i }))
  // What the keyboard is on has to be there for a screen reader, wherever it was scrolled to
  const activeAt = shown.indexOf(active)
  if (activeAt !== -1 && (activeAt < first || activeAt >= last)) {
    drawn.push({ element: active, at: activeAt })
  }
  const rowId = (element: number): string => `${id}-${element}`
  const hidden = t('phoneRecorder.inspect.hidden')

  return (
    <div
      ref={box}
      role="tree"
      tabIndex={0}
      aria-label={t('phoneRecorder.inspect.tree')}
      aria-busy={busy}
      aria-activedescendant={activeAt === -1 ? undefined : rowId(active)}
      onKeyDown={onKeyDown}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      style={{ height: HEIGHT_PX }}
      className="group overflow-auto border border-neutral-bdr rounded text-xs focus:outline-none focus:ring-2 focus:ring-ruby"
    >
      <div role="presentation" className="relative" style={{ height: shown.length * ROW_PX }}>
        {drawn.map(({ element, at }) => {
          const { depth, type, name, id: given } = rows[element]
          const { hasChildren, size, position } = families[element]
          const isOpen = hasChildren && !closed.has(element)
          const isSelected = element === selected
          return (
            <div
              key={element}
              id={rowId(element)}
              role="treeitem"
              aria-level={depth + 1}
              aria-setsize={size}
              aria-posinset={position}
              aria-selected={isSelected}
              {...(hasChildren && { 'aria-expanded': isOpen })}
              onClick={() => {
                setActive(element)
                onSelect(element)
              }}
              style={{
                top: at * ROW_PX,
                height: ROW_PX,
                paddingLeft: 4 + Math.min(depth, MAX_INDENT) * INDENT_PX
              }}
              className={`absolute inset-x-0 flex items-center gap-1 pr-2 whitespace-nowrap ${
                busy ? 'cursor-progress' : 'cursor-pointer'
              } ${
                isSelected ? 'bg-blue-100' : 'hover:bg-neutral-50'
              } ${element === active ? 'group-focus:outline group-focus:outline-2 group-focus:-outline-offset-2 group-focus:outline-blue-700' : ''} ${
                visible(element) ? 'text-neutral-dark' : 'text-neutral-md italic'
              }`}
            >
              <span
                aria-hidden
                className="w-3 shrink-0 text-center"
                onClick={(e) => {
                  if (!hasChildren) return
                  e.stopPropagation()
                  setActive(element)
                  toggle(element, !isOpen)
                }}
              >
                {hasChildren ? (isOpen ? '▾' : '▸') : ''}
              </span>
              <span className="font-medium shrink-0">{type}</span>
              {name !== '' && <span className="truncate">{name ?? hidden}</span>}
              {given !== '' && (
                <span className={`truncate ${visible(element) ? 'text-neutral-dk' : ''}`}>
                  #{given ?? hidden}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default ElementTree
