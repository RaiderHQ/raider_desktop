import { withinRow, type RowPick } from './rowLocator'
import type { RowFinder, SelectorPick } from './selectorStrategy'

const EDITABLE = '[contenteditable]:not([contenteditable="false"])'
const NOT_EDITED = /^(?:button|submit|reset|image|hidden)$/

const isField = (el: EventTarget | null): el is Element =>
  el instanceof Element &&
  (el.localName === 'input'
    ? !NOT_EDITED.test((el as HTMLInputElement).type)
    : el.matches(`textarea, select, ${EDITABLE}`))

/**
 * Picks for the recorded events. A field's typing is recorded once it is over, when the page
 * may show other texts in its row (a new total, a preview), and a test starts from the page as
 * it was. So the row of a field is looked for before the edit and kept until the edit is
 * recorded. Only the row: the rest of the pick is made at the event, as for any element.
 *
 * `pick` is the selector strategy with the project's settings; `usesRows` whether the project
 * finds rows by text (nothing is done ahead otherwise).
 */
export function installFieldPicks(
  win: Window,
  pick: (el: Element, rows: boolean | RowFinder) => SelectorPick,
  usesRows: () => boolean
): {
  pickFor(el: Element): SelectorPick
  recorded(el: Element): void
  pickNow(el: Element): SelectorPick
} {
  // null: no row to use. undefined: not looked for before the edit, or not needed then
  const before = new WeakMap<Element, RowPick | null | undefined>()

  const look = (el: Element): void => {
    if (!usesRows()) return
    let row: RowPick | null | undefined
    pick(el, (field, kinds) => (row = withinRow(field, kinds, { late: false })))
    before.set(el, row)
  }

  const late: RowFinder = (el, kinds) => withinRow(el, kinds, { late: true })

  const lookIfNew = ({ target }: Event): void => {
    // A field that isn't focused yet is looked at when it is
    if (!isField(target) || before.has(target) || target !== win.document.activeElement) return
    look(target)
  }
  // On the window in the capture phase, so the page hasn't reacted yet. The rest are for the next
  // edit after a recorded one, in a field that kept the focus
  for (const type of ['focus', 'keydown', 'beforeinput', 'pointerdown']) {
    win.addEventListener(type, lookIfNew, true)
  }
  // The window losing the focus blurs the field too, but the edit goes on: the field stays active
  win.addEventListener(
    'blur',
    ({ target }) => {
      if (isField(target) && target !== win.document.activeElement) before.delete(target)
    },
    true
  )
  // Edited before anything was looked for: it is too late now
  win.addEventListener(
    'input',
    ({ target }) => {
      if (isField(target) && !before.has(target)) before.set(target, undefined)
    },
    true
  )

  return {
    /** The pick of an event on el. */
    pickFor(el): SelectorPick {
      if (!usesRows()) return pick(el, false)
      if (!isField(el)) return pick(el, true)
      return pick(
        el,
        (field, kinds) =>
          before.get(field) ?? (before.get(field) === null ? null : late(field, kinds))
      )
    },
    /** The edit of el is a step now; the next one starts from the page as it is then. */
    recorded(el): void {
      before.delete(el)
    },
    /** The pick of an element the user points at, from the page as it is. */
    pickNow(el): SelectorPick {
      return pick(el, usesRows() && (isField(el) ? late : true))
    }
  }
}
