import { ROW_TEXT_MAX, type InnerLocator, type Locator } from '../shared/types/step'
import { isInnerRole, testIdCss, textXPath, withinXPath } from '../shared/locatorSelectors'
import { NAME_MAX, normalizedText } from './accessibleName'
import {
  allElements,
  isHidden,
  nameInPage,
  namedByContent,
  normalize,
  roleInPage,
  shownText,
  spend,
  startWork
} from './roleEngine'

// An element that no name of its own finds, looked for in its table row or list item instead:
// "the Remove button in the row with Ada". The row is known by a text it shows and no other row
// does, by the runtime's rule: a case-insensitive part of the shown text.

type ContainerRole = 'row' | 'listitem'
/** A way to look inside the row, in the order of the user's priority. */
export type InnerKind = 'role' | 'text' | { testId: string }

const MAX_CONTAINERS = 5
const MAX_TEXTS = 20
// After this many texts an inner locator's fallback most likely fails whatever the text
const MAX_FAILURES = 3
// The app keeps this much of a selector picked in the page (pickMode's assertionRequestFrom)
const MAX_XPATH = 2000

const CONTAINERS: Record<ContainerRole, string> = {
  row: 'tr, [role="row"]',
  listitem: 'li, [role="listitem"]'
}
const CELLS = 'td, th, [role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]'
const HEADERS = 'th, [role="rowheader"]'
// What they hold is typed or chosen by the user, not a text of the row
const FIELDS =
  'select, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'

const isContainerRole = (role: string | null): role is ContainerRole =>
  role === 'row' || role === 'listitem'

const DATE_AND_UNIT_WORDS =
  /(?<!\p{L})(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|today|yesterday|tomorrow|just|now|ago|at|st|nd|rd|th|am|pm|utc|gmt|t|z|s|m|h|d|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?|usd|eur|gbp|chf|jpy|sek|nok|dkk|kr|aud|cad|kg|g|km|kb|mb|gb|tb)(?!\p{L})/giu

const UNIT =
  '(?:s|m|h|d|w|y|mo|secs?|seconds?|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?)'
const COUNT = '(?:\\d{1,4}|an?|one|(?:a )?few)'
// "updated 5 min ago", "in about 3 days": the other words don't make it stay the same
const RELATIVE_TIME = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${COUNT} ?${UNIT} ago|in (?:about |around |over |almost )?${COUNT} ?${UNIT}|moments? ago|just now)(?![\\p{L}\\p{N}])`,
  'iu'
)

/** A number, date, time or amount: it changes while the row stays the same. */
export const looksVolatile = (text: string): boolean =>
  RELATIVE_TIME.test(text) || !/\p{L}/u.test(text.replace(DATE_AND_UNIT_WORDS, ''))

interface RowText {
  text: string
  header: boolean
  /** The target's own, or part of it */
  own: boolean
}

const inside = (target: Element, container: Element, node: Node): boolean =>
  target !== container && target.contains(node)

function cellTexts(row: Element, target: Element): RowText[] {
  return Array.from(row.querySelectorAll(CELLS))
    .filter((cell) => cell.parentElement?.closest(CONTAINERS.row) === row)
    .filter((cell) => !cell.querySelector(FIELDS) && !cell.closest(FIELDS))
    .flatMap((cell) => {
      const header = cell.matches(HEADERS)
      const text = shownText(cell)
      if (cell === target || !cell.contains(target)) {
        return [{ text, header, own: inside(target, row, cell) }]
      }
      // "Ada" of "Ada Follow"; when the row doesn't show the rest in one piece, it won't match
      const rest = shownText(cell, undefined, target)
      return [
        { text: rest, header, own: false },
        { text, header, own: true }
      ]
    })
}

function leafTexts(container: Element, role: ContainerRole, target: Element): RowText[] {
  const out: RowText[] = []
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  while (out.length < MAX_TEXTS && walker.nextNode()) {
    spend(1)
    const node = walker.currentNode
    const parent = node.parentElement
    // A nested item's texts are its own
    if (!parent || parent.closest(CONTAINERS[role]) !== container || parent.closest(FIELDS))
      continue
    const text = node.nodeValue ?? ''
    if (text.trim()) out.push({ text, header: false, own: inside(target, container, node) })
  }
  return out
}

/** The target is a field, and its row's texts may follow what is typed in it. */
export interface FieldEdit {
  /** The page has already changed with the edit; otherwise it is as it was before */
  late: boolean
  /** For a step that types, not one that only looks at the field or clicks it */
  typing: boolean
}

// As words, so a value is not found inside a longer word
const asWords = (text: string): string =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `

const fieldValue = (field: Element): string =>
  field.localName === 'input' || field.localName === 'textarea'
    ? (field as HTMLInputElement).value
    : shownText(field)

/**
 * Whether a text may follow what is typed in the field (a total, a preview), so the row can't be
 * known by it. Before the edit it still matters: the test clears the field and then finds the row
 * again to type, and the page has reacted to the clearing.
 */
function followsField(field: Element, { late, typing }: FieldEdit): (text: string) => boolean {
  const typed = !/^(?:checkbox|radio)$/.test((field as HTMLInputElement).type)
  const value = typed ? normalize(fieldValue(field)).toLowerCase() : ''
  const words = asWords(value)
  return (text) => {
    if (typed && typing && /\p{N}/u.test(text)) return true
    if ((late || typed) && looksVolatile(text)) return true
    if (late) return value !== '' && text.toLowerCase().includes(value)
    return words.trim() !== '' && asWords(text).includes(words)
  }
}

/** The texts to know the container by, best first. */
function rowTexts(
  container: Element,
  role: ContainerRole,
  target: Element,
  edit: FieldEdit | undefined
): string[] {
  const cells = role === 'row' ? cellTexts(container, target) : []
  const found = cells.length > 0 ? cells : leafTexts(container, role, target)
  const targetTexts =
    target === container ? [] : [normalize(shownText(target)), nameInPage(target) ?? '']
  const own = new Set(targetTexts.map((text) => text.toLowerCase()))
  const follows = edit ? followsField(target, edit) : (): boolean => false
  const rank = (t: RowText): number => {
    if (t.own || own.has(t.text.toLowerCase())) return 3
    if (looksVolatile(t.text)) return 2
    return t.header ? 0 : 1
  }
  const ranked = found
    .map((t) => ({ ...t, text: normalize(t.text) }))
    .filter((t) => t.text.length <= ROW_TEXT_MAX && /[\p{L}\p{N}]/u.test(t.text))
    .filter((t) => !follows(t.text))
    .map((t) => ({ text: t.text, rank: rank(t) }))
    .sort((a, b) => a.rank - b.rank)
  return Array.from(new Set(ranked.map((t) => t.text))).slice(0, MAX_TEXTS)
}

const evaluate = (xpath: string, context: Node): XPathResult =>
  document.evaluate(xpath, context, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)

const finds = (found: XPathResult, el: Element): boolean =>
  found.snapshotLength === 1 && found.snapshotItem(0) === el

function roleInners(target: Element, within: Element[]): InnerLocator[] {
  const role = roleInPage(target)
  if (!role || !isInnerRole(role)) return []
  const same = within.filter((el) => roleInPage(el) === role && !isHidden(el))
  if (!same.includes(target)) return []
  const inners: InnerLocator[] = []
  const names = same.map(nameInPage)
  const name = names[same.indexOf(target)]
  // A name that can't be read may be the same one
  const alone = !names.includes(null) && names.filter((n) => n === name).length === 1
  if (name && name.length <= NAME_MAX && alone) inners.push({ by: 'role', role, name })
  if (same.length === 1) inners.push({ by: 'role', role })
  return inners
}

/** The locators that find target, and nothing else, inside container by the runtime's rules. */
function innerLocators(target: Element, container: Element, kinds: InnerKind[]): InnerLocator[] {
  const within = allElements(container)
  return kinds.flatMap((kind): InnerLocator[] => {
    if (kind === 'role') return roleInners(target, within)
    if (kind === 'text') {
      const text = normalizedText(target)
      if (!text || text.length > NAME_MAX) return []
      spend(within.length)
      const unique = finds(evaluate(`.${textXPath(text)}`, container), target)
      return unique ? [{ by: 'text', text }] : []
    }
    const value = target.getAttribute(kind.testId)
    if (!value) return []
    const found = container.querySelectorAll(testIdCss(kind.testId, value))
    return found.length === 1 ? [{ by: 'testId', attribute: kind.testId, value }] : []
  })
}

function search(target: Element, kinds: InnerKind[], edit?: FieldEdit): RowPick | null {
  if (target.getRootNode() !== document) return null
  const containers: Element[] = []
  for (let n: Element | null = target; n; n = n.parentElement) {
    if (isContainerRole(roleInPage(n)) && containers.length < MAX_CONTAINERS) containers.push(n)
  }
  if (containers.length === 0) return null

  const page = allElements(document)
  const shown = new Map<Element, string>()
  const shows = (el: Element, text: string): boolean => {
    if (!shown.has(el)) shown.set(el, normalize(shownText(el)).toLowerCase())
    return shown.get(el)!.includes(text.toLowerCase())
  }

  for (const container of containers) {
    const role = roleInPage(container) as ContainerRole
    const inners = container === target ? [null] : innerLocators(target, container, kinds)
    if (inners.length === 0) continue
    const peers = page.filter((el) => roleInPage(el) === role)
    const failures = new Map<InnerLocator | null, number>()
    for (const text of rowTexts(container, role, target, edit)) {
      if (isHidden(container) || !shows(container, text)) continue
      if (peers.some((el) => el !== container && shows(el, text) && !isHidden(el))) continue
      for (const inner of inners) {
        const failed = failures.get(inner) ?? 0
        if (failed >= MAX_FAILURES) continue
        const selector = withinXPath({ role, text }, inner)
        if (!selector || selector.length > MAX_XPATH) continue
        spend(page.length)
        if (finds(evaluate(selector, document), target)) {
          const locator: Locator = { by: 'within', container: { role, text }, inner }
          const readsText =
            inner === null ||
            inner.by === 'text' ||
            (inner.by === 'role' && inner.name !== undefined && namedByContent(target)) ||
            normalize(shownText(target)).toLowerCase().includes(text.toLowerCase())
          return { selector, strategy: 'xpath', locator, readsText }
        }
        failures.set(inner, failed + 1)
      }
    }
  }
  return null
}

export interface RowPick {
  selector: string
  strategy: 'xpath'
  locator: Locator
  /** Found by the target's own text, so a check that the text becomes another one can't use it */
  readsText: boolean
}

/**
 * target found through the nearest row or list item around it (or as that row) that a text
 * identifies; null when none does. Both the runtime's finds and the XPath fallback have been
 * checked to find exactly this element.
 */
export function withinRow(target: Element, kinds: InnerKind[], edit?: FieldEdit): RowPick | null {
  startWork()
  try {
    // A field's own text (contenteditable) is what was just typed
    return search(target, edit?.late ? kinds.filter((kind) => kind !== 'text') : kinds, edit)
  } catch {
    // Too big, not covered, or a page that breaks the DOM calls: the event is still recorded,
    // with the locator it has today
    return null
  }
}
