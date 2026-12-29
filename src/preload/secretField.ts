import { isSameField, ownNames, type FieldNames } from '../shared/sameField'
import { labelledBy, labelText, looksGenerated } from './accessibleName'

type Input = HTMLInputElement

// A field is secret when it is a password input, or when its autocomplete hint
// names a password (e.g. a "show password" toggle that switched it to text).
const saysSo = (input: Input): boolean =>
  input.type.toLowerCase() === 'password' || /password/i.test(input.autocomplete)

// What the password fields of this page were called. By element too, for one that shows its
// password; and by name, as a page can put another field in its place for that
let seen = new WeakMap<Element, string>()
let known = new Map<string, FieldNames>()

function namesOf(input: Input): FieldNames {
  const names = {
    id: looksGenerated(input.id) ? '' : input.id,
    name: input.name,
    'aria-label': input.getAttribute('aria-label'),
    label: labelledBy(input) || labelText(input),
    placeholder: input.placeholder
  }
  return Object.fromEntries(
    Object.entries(names).filter((entry): entry is [string, string] => !!entry[1])
  )
}

/**
 * Whether a text field was a password field before. Only as long as it is called the same: a page
 * can use one element for the next step of a form, where it is another field.
 */
function wasSecret(input: Input): boolean {
  if (known.size === 0 || input.type !== 'text') return false
  const names = namesOf(input)
  const before = seen.get(input)
  if (before) return before === JSON.stringify(names)
  return [...known.values()].some((field) => isSameField(field, names))
}

function look(doc: Document): void {
  const inputs = Array.from(doc.querySelectorAll('input'))
  const secrets = inputs.filter(saysSo)
  if (secrets.length === 0) return
  const others = inputs.filter((input) => !saysSo(input) && !wasSecret(input)).map(namesOf)
  for (const input of secrets) {
    const names = namesOf(input)
    // Without any, nothing would tell it from the next field
    if (Object.keys(names).length === 0) continue
    seen.set(input, JSON.stringify(names))
    const own = ownNames(names, others)
    known.set(JSON.stringify(own), own)
  }
}

/**
 * Remembers the password fields of the page, so that one that shows its password is still known
 * for what it is. It looks before the page reacts to anything the user does.
 */
export function watchSecretFields(win: Window): void {
  seen = new WeakMap()
  known = new Map()
  for (const type of ['pointerdown', 'click', 'focusin', 'keydown', 'input', 'change']) {
    win.addEventListener(type, () => look(win.document), true)
  }
}

export function isSecretField(el: Element): boolean {
  return el.tagName === 'INPUT' && (saysSo(el as Input) || wasSecret(el as Input))
}

/** The words of its label, which tell a field from the next one that is found the same way */
export const fieldLabel = (el: Element): string | undefined =>
  (labelledBy(el) || labelText(el))?.slice(0, 200)

/** What the recorder sends for a changed field: its value, or only a flag for a secret. */
export function fieldValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
): { value: string; fieldLabel?: string } | { secret: true; fieldLabel?: string } {
  const label = { fieldLabel: fieldLabel(el) }
  return isSecretField(el) ? { secret: true, ...label } : { value: el.value, ...label }
}
