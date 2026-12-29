import { withinRow, type RowPick } from './rowLocator'
import type { RowFinder, SelectorPick } from './selectorStrategy'

const EDITABLE = '[contenteditable]:not([contenteditable="false"])'
const NOT_EDITED = /^(?:button|submit|reset|image|hidden)$/

const isField = (el: EventTarget | null): el is Element =>
  el instanceof Element &&
  (el.localName === 'input'
    ? !NOT_EDITED.test((el as HTMLInputElement).type)
    : el.matches(`textarea, select, ${EDITABLE}`))

const contentOf = (field: Element): string =>
  'value' in field ? String(field.value) : (field.textContent ?? '')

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
  clickOn(el: Element): SelectorPick
  recorded(el: Element): void
  pickNow(el: Element, typing: boolean): SelectorPick
} {
  // null: no row to use. undefined: not looked for before the edit, or not needed then
  const before = new WeakMap<Element, RowPick | null | undefined>()

  const look = (el: Element): void => {
    if (!usesRows()) return
    let row: RowPick | null | undefined
    pick(el, (field, kinds) => (row = withinRow(field, kinds, { late: false, typing: true })))
    before.set(el, row)
  }

  const late =
    (typing: boolean): RowFinder =>
    (el, kinds) =>
      withinRow(el, kinds, { late: true, typing })

  // The field's value as of its last edit. Another one now means that the page has put it there
  // (cleared it for the next entry), so the next key starts a new edit
  const editedTo = new WeakMap<Element, string>()
  const isEdited = (el: Element): boolean => editedTo.has(el) && editedTo.get(el) === contentOf(el)

  // The field whose key is down: beforeinput follows its keydown, and both repeat while it is held
  let keyDownIn: EventTarget | null = null

  // The pick for the click that gives a field the focus, which the page may react to before it.
  // Any later event on the field starts from the page as it is then
  const clickPicks = new WeakMap<Element, SelectorPick>()

  // The page may go on changing (still loading, sorted again) until the field is edited, so the
  // row is looked for on each event that can start an edit
  const lookUntilEdited = (event: Event): void => {
    const { target, type } = event
    const byKey = keyDownIn !== null
    if (target instanceof Element) clickPicks.delete(target)
    if (type === 'keydown') {
      if ((event as KeyboardEvent).repeat) return
      keyDownIn = target
    } else if (type === 'beforeinput') {
      if (keyDownIn === target) return
    } else keyDownIn = null
    // A field that isn't focused yet is looked at when it is
    if (!isField(target) || target !== win.document.activeElement || isEdited(target)) return
    look(target)
    if (type === 'focus' && !byKey && usesRows()) clickPicks.set(target, pick(target, true))
  }
  // On the window in the capture phase, so the page hasn't reacted yet
  for (const type of ['focus', 'keydown', 'beforeinput', 'pointerdown']) {
    win.addEventListener(type, lookUntilEdited, true)
  }
  win.addEventListener('keyup', () => (keyDownIn = null), true)

  const forget = (el: Element): void => {
    before.delete(el)
    editedTo.delete(el)
    clickPicks.delete(el)
  }
  // The window losing the focus blurs the field too, but the edit goes on: the field stays active
  win.addEventListener(
    'blur',
    ({ target }) => {
      if (isField(target) && target !== win.document.activeElement) forget(target)
    },
    true
  )
  win.addEventListener(
    'input',
    ({ target }) => {
      if (!isField(target)) return
      // Edited before anything was looked for: it is too late now
      if (!before.has(target)) before.set(target, undefined)
      editedTo.set(target, contentOf(target))
      // The page may format what was typed, which is still the same edit; an emptied field is not
      setTimeout(() => {
        const content = contentOf(target)
        if (editedTo.has(target) && content !== '') editedTo.set(target, content)
      })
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
          before.get(field) ?? (before.get(field) === null ? null : late(true)(field, kinds))
      )
    },
    /** The pick of a click on el: it changes nothing in the row, and neither does its step. */
    clickOn(el): SelectorPick {
      const onFocus = clickPicks.get(el)
      clickPicks.delete(el)
      return isEdited(el) ? this.pickFor(el) : (onFocus ?? pick(el, usesRows()))
    },
    /** The edit of el is a step now; the next one starts from the page as it is then. */
    recorded: forget,
    /** The pick of an element the user points at, from the page as it is; `typing` for a step. */
    pickNow(el, typing): SelectorPick {
      return pick(el, usesRows() && (isField(el) ? late(typing) : true))
    }
  }
}
