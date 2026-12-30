import { isSameField, ownNames, type FieldNames } from '../shared/sameField'
import { isPasswordFieldName } from '../shared/passwordCode'
import { labelledBy, labelText, labelWords, looksGenerated } from './accessibleName'

type Input = HTMLInputElement

// A field is secret when it is a password input, or when its autocomplete hint
// names a password (e.g. a "show password" toggle that switched it to text).
const isMarked = (input: Input): boolean =>
  input.type.toLowerCase() === 'password' || /password/i.test(input.autocomplete)

/** A password field when the user last did something, before the page reacted to it */
interface Before {
  names: string
  /** Only to compare with what is in it next; it is sent nowhere */
  content: string
  isShown: boolean
}

// The password fields of this page by element, for one that shows its password; 'another' once the
// page uses it for another field. And what they were called, as a page can put another element in
// the place of one for that
let seen = new WeakMap<Element, Before | 'another'>()
let known = new Map<string, FieldNames>()
// What a field was called while it was marked as one for a password, or when the page began to use
// it for another. A page can leave these on it, so only a name that is new since then tells
let earlier = new WeakMap<Element, FieldNames>()

/** All that can say what is in the field, also what is too long or too unsteady to know it by */
const tellingNames = (input: Input): FieldNames => ({
  id: input.id,
  name: input.name,
  labelledBy: labelledBy(input),
  'aria-label': input.getAttribute('aria-label') ?? '',
  label: labelWords(input),
  placeholder: input.placeholder
})

// What else a label can have in it: "Password Hide", "Password Forgot your password?"
const BESIDE_NAME =
  /(?:\s|(?<=[a-z*:]))(?:(?:[Ss]how|[Hh]ide)(?: password)?|[Ff]org[oe]t(?:ten)?\b.*)$/

/** Whether a text field is called one for a password: it can show it before it was ever hidden */
function isNamed(input: Input): boolean {
  if (input.type !== 'text') return false
  const before = earlier.get(input)
  return Object.entries(tellingNames(input)).some(
    ([key, name]) =>
      name !== before?.[key] &&
      (key === 'id' || key === 'name'
        ? isPasswordFieldName(name, 'id')
        : isPasswordFieldName(name.replace(BESIDE_NAME, ''), 'words'))
  )
}

const saysSo = (input: Input): boolean => isMarked(input) || isNamed(input)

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
 * Whether the element is the password field it was, now that it is a text field. A page that shows
 * the password keeps it there, whatever else changes. One that uses the element for the next step
 * of a form empties or fills it. Without a password in it, only the names tell.
 */
function isStill({ names, content, isShown }: Before, input: Input): boolean {
  if (content && input.value === content) return true
  if (content && !isShown) return false
  const now = namesOf(input)
  return Object.keys(now).length > 0 && JSON.stringify(now) === names
}

/** Whether a text field was a password field before */
function wasSecret(input: Input): boolean {
  if (input.type !== 'text') return false
  const before = seen.get(input)
  if (before) return before !== 'another' && isStill(before, input)
  if (known.size === 0) return false
  const names = namesOf(input)
  return [...known.values()].some((field) => isSameField(field, names))
}

const remember = (input: Input, names: FieldNames): unknown =>
  seen.set(input, {
    names: JSON.stringify(names),
    content: input.value,
    isShown: input.type === 'text'
  })

function look(doc: Document, target: EventTarget | null): void {
  const inputs = Array.from(doc.querySelectorAll('input'))
  for (const input of inputs) {
    // Reading the names of every field at each key takes too long on a large page
    if (isMarked(input) || (!seen.has(input) && input !== target)) continue
    if (isSecretField(input)) remember(input, namesOf(input))
    else if (seen.has(input)) {
      seen.set(input, 'another')
      earlier.set(input, tellingNames(input))
    }
  }
  const secrets = inputs.filter(isMarked)
  if (secrets.length === 0) return
  const others = inputs.filter((input) => !isSecretField(input)).map(namesOf)
  for (const input of secrets) {
    const names = namesOf(input)
    remember(input, names)
    earlier.set(input, tellingNames(input))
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
  earlier = new WeakMap()
  for (const type of [
    'pointerdown',
    'click',
    'focusin',
    'keydown',
    'beforeinput',
    'input',
    'change'
  ]) {
    win.addEventListener(type, ({ target }) => look(win.document, target), true)
  }
}

export function isSecretField(el: Element): boolean {
  return el.tagName === 'INPUT' && (saysSo(el as Input) || wasSecret(el as Input))
}

/** The words of its label, which tell a field from the next one that is found the same way */
export const fieldLabel = (el: Element): string | undefined =>
  (labelledBy(el) || labelText(el))?.slice(0, 200)

/** Whether the element was a password field and is another field now, whatever it is found by */
export const isReused = (el: Element): boolean => seen.has(el) && !isSecretField(el)

/** What the recorder sends for a changed field: its value, or only a flag for a secret. */
export function fieldValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
): ({ value: string } | { secret: true }) & { fieldLabel?: string; reused: boolean } {
  const facts = { fieldLabel: fieldLabel(el), reused: isReused(el) }
  return isSecretField(el) ? { secret: true, ...facts } : { value: el.value, ...facts }
}
