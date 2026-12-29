// The part of the runtime's role engine (lib/ruby_raider/runtime/js/role_engine.js, 4.3.0) that
// a row step depends on: which elements are rows and list items, what they show, and the role
// and name of what is inside them. It has to agree with the engine, or a step that is unique
// here is ambiguous in the test; whatever it can't tell throws NotCovered, and no row is used.

/** The page needs a rule this mirror doesn't have, or is too big to look through on a click. */
export class NotCovered extends Error {}

// Elements looked at for one recorded event. A 2000-row table of 42,000 elements takes about
// 130,000 (its list, its rows' texts, one fallback checked): some 55 ms in Chromium.
const BUDGET = 300_000
let left = BUDGET

// The document's labels by their field, read once for each recorded event
let labelsByField: Map<Element, Element[]> | null = null

export const startWork = (): void => {
  left = BUDGET
  labelsByField = null
}
export function spend(elements: number): void {
  left -= elements
  if (left < 0) throw new NotCovered('page too big')
}

const ROLES = new Set(
  (
    'alert alertdialog application article banner blockquote button caption cell checkbox code ' +
    'columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed ' +
    'figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math ' +
    'menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation ' +
    'progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider ' +
    'spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer ' +
    'toolbar tooltip tree treegrid treeitem'
  ).split(' ')
)
const NAMED_BY_CONTENT = ['button', 'link', 'heading', 'checkbox', 'radio']
const INPUT_ROLES: Record<string, string> = {
  button: 'button',
  image: 'button',
  reset: 'button',
  submit: 'button',
  checkbox: 'checkbox',
  radio: 'radio',
  number: 'spinbutton',
  search: 'searchbox',
  email: 'textbox',
  tel: 'textbox',
  text: 'textbox',
  url: 'textbox',
  password: 'textbox'
}
const LIST_INPUTS = ['search', 'email', 'tel', 'text', 'url']
const PLACEHOLDER_TYPES = ['text', 'search', 'url', 'tel', 'email', 'password', 'number']
const NO_TEXT = new Set(
  'script style noscript template textarea title desc video audio canvas object iframe'.split(' ')
)

export const normalize = (text: string): string => text.replace(/\s+/g, ' ').trim()

function shownParent(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot
  return el.parentElement ?? (el.parentNode as ShadowRoot | null)?.host ?? null
}

function shownChildren(el: Element): ArrayLike<Node> {
  if (el.shadowRoot) return el.shadowRoot.childNodes
  const slotted = el.localName === 'slot' ? (el as HTMLSlotElement).assignedNodes() : []
  return slotted.length ? slotted : el.childNodes
}

/** Every element under root, those in open shadow roots included. */
export function allElements(root: ParentNode, out: Element[] = []): Element[] {
  const found = root.querySelectorAll('*')
  spend(found.length)
  for (const el of Array.from(found)) {
    out.push(el)
    if (el.shadowRoot) allElements(el.shadowRoot, out)
  }
  return out
}

function isListItem(el: Element): boolean {
  let list = shownParent(el)
  while (list?.localName === 'slot') list = shownParent(list)
  return !!list && ['ul', 'ol', 'menu'].includes(list.localName)
}

/** The engine's role, or null when it is none that a row step looks for. */
export function roleInPage(el: Element): string | null {
  const explicit = el.getAttribute('role')
  if (explicit) {
    const known = explicit
      .toLowerCase()
      .split(/\s+/)
      .find((token) => ROLES.has(token))
    if (known) return known
  }
  switch (el.localName) {
    case 'tr':
      return 'row'
    case 'li':
      return isListItem(el) ? 'listitem' : null
    case 'button':
      return 'button'
    case 'a':
    case 'area':
      return el.hasAttribute('href') ? 'link' : null
    case 'textarea':
      return 'textbox'
    case 'select':
      return (el as HTMLSelectElement).multiple || (el as HTMLSelectElement).size > 1
        ? 'listbox'
        : 'combobox'
    case 'input': {
      const { type } = el as HTMLInputElement
      if (el.hasAttribute('list') && LIST_INPUTS.includes(type)) return 'combobox'
      return Object.hasOwn(INPUT_ROLES, type) ? INPUT_ROLES[type] : null
    }
    default:
      return /^h[1-6]$/.test(el.localName) ? 'heading' : null
  }
}

const ariaHidden = (el: Element): boolean => el.getAttribute('aria-hidden') === 'true'

function hiddenSelf(el: Element, style: CSSStyleDeclaration): boolean {
  if (ariaHidden(el) || (el.localName === 'input' && (el as HTMLInputElement).type === 'hidden')) {
    return true
  }
  return (
    (style.display === 'none' && el.localName !== 'area') ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse'
  )
}

export function isHidden(el: Element): boolean {
  let owner = el
  for (let up = shownParent(owner); up; up = shownParent(owner)) {
    if (getComputedStyle(owner).display !== 'contents') break
    owner = up
  }
  if (el.localName !== 'area' && owner.checkVisibility && !owner.checkVisibility()) return true
  for (let n: Element | null = el; n; n = shownParent(n)) {
    spend(1)
    if (ariaHidden(n)) return true
    if (n.localName !== 'area' && getComputedStyle(n).display === 'none') return true
  }
  return hiddenSelf(el, getComputedStyle(el))
}

// Text of a block is set off by spaces, as both of the engine's walks do
const spaced = (text: string, { display }: CSSStyleDeclaration): string =>
  display === 'contents' || display.startsWith('inline') ? text : ` ${text} `

const selectedText = (select: HTMLSelectElement): string =>
  Array.from(select.selectedOptions, (option) => option.textContent).join(' ')

/**
 * The text a person sees in el (the engine's shownText); values typed into fields are not text.
 * `skip` is left out.
 */
export function shownText(el: Element, style = getComputedStyle(el), skip?: Element): string {
  spend(1)
  if (el.localName === 'br') return ' '
  if (NO_TEXT.has(el.localName)) return ''
  const seen = style.visibility === 'visible'
  if (el.localName === 'input') {
    const { type, value } = el as HTMLInputElement
    return seen && /^(button|submit|reset)$/.test(type) ? value : ''
  }
  if (el.localName === 'select' && roleInPage(el) === 'combobox') {
    return seen ? selectedText(el as HTMLSelectElement) : ''
  }
  const closed = el.localName === 'details' && !(el as HTMLDetailsElement).open
  const nodes = closed
    ? Array.from(el.children)
        .filter((child) => child.localName === 'summary')
        .slice(0, 1)
    : shownChildren(el)
  let out = ''
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.nodeType === Node.TEXT_NODE) {
      if (seen) out += node.nodeValue
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const child = node as Element
      if (child === skip) continue
      const childStyle = getComputedStyle(child)
      if (ariaHidden(child) || childStyle.display === 'none') continue
      out += spaced(shownText(child, childStyle, skip), childStyle)
    }
  }
  return out
}

function childrenName(el: Element, skip?: Element): string {
  let out = ''
  const nodes = shownChildren(el)
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue
    else if (node.nodeType === Node.ELEMENT_NODE && node !== skip) {
      const child = node as Element
      out += spaced(nameOf(child, false, skip), getComputedStyle(child))
    }
  }
  return out
}

// Named by more than its own markup, or holding a value the engine reads into the name
const NOT_COVERED =
  '[aria-labelledby], input, select, textarea, table, fieldset, figure, [role="textbox"], ' +
  '[role="combobox"], [role="listbox"], [role="slider"], [role="spinbutton"]'

/** `el.labels`, which looks through the whole document again for each new field. */
function labelsOf(el: Element): Element[] {
  if (!('labels' in el)) return []
  if (el.getRootNode() !== document) return Array.from((el as HTMLInputElement).labels ?? [])
  if (!labelsByField) {
    labelsByField = new Map()
    const all = document.querySelectorAll('label')
    spend(all.length)
    for (const label of Array.from(all)) {
      const field = label.control
      if (field) labelsByField.set(field, [...(labelsByField.get(field) ?? []), label])
    }
  }
  return labelsByField.get(el) ?? []
}

function nameOf(el: Element, top: boolean, skip?: Element): string {
  spend(1)
  if (top ? isHidden(el) : hiddenSelf(el, getComputedStyle(el))) return ''
  if (top ? el.hasAttribute('aria-labelledby') : el.matches(NOT_COVERED)) {
    throw new NotCovered('name')
  }
  const label = el.getAttribute('aria-label')
  if (label && normalize(label)) return label
  const type = el.localName === 'input' ? (el as HTMLInputElement).type : ''
  if (/^(button|submit|reset)$/.test(type)) return (el as HTMLInputElement).value
  let text = ''
  if (el.localName === 'img' || el.localName === 'area' || type === 'image') {
    text = el.getAttribute('alt') ?? ''
  } else {
    text = labelsOf(el)
      .map((l) => childrenName(l, el))
      .join(' ')
  }
  if (normalize(text)) return text
  if (!top || NAMED_BY_CONTENT.includes(roleInPage(el) ?? '')) {
    text = childrenName(el, skip)
    if (normalize(text)) return text
  }
  const title = el.getAttribute('title')
  if (title && normalize(title)) return title
  return el.localName === 'textarea' || PLACEHOLDER_TYPES.includes(type)
    ? (el.getAttribute('placeholder') ?? '')
    : ''
}

/** The engine's accessible name of el; null when it is made in a way that isn't covered here. */
export function nameInPage(el: Element): string | null {
  try {
    return normalize(nameOf(el, true))
  } catch (error) {
    if (error instanceof NotCovered && left >= 0) return null
    throw error
  }
}

/** Whether the text in el is its name, so another text would be another name. */
export const namedByContent = (el: Element): boolean =>
  !normalize(el.getAttribute('aria-label') ?? '') &&
  normalize(childrenName(el)) !== '' &&
  normalize(childrenName(el)) === nameInPage(el)
