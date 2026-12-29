type Input = HTMLInputElement

const NOT_TYPED = /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/

// A field is secret when it is a password input, or when its autocomplete hint
// names a password (e.g. a "show password" toggle that switched it to text).
const saysSo = (input: Input): boolean =>
  input.type.toLowerCase() === 'password' || /password/i.test(input.autocomplete)

// The fields of this page that were secret once, and what names them: a page can also put another
// field in the place of the one whose password it shows
let seen = new WeakSet<Element>()
let names = new Set<string>()

const namesOf = (input: Input): string[] =>
  ['id', 'name', 'aria-label', 'placeholder']
    .filter((attribute) => input.getAttribute(attribute))
    .map((attribute) => `${attribute} ${input.getAttribute(attribute)}`)

function look(doc: Document): void {
  const inputs = Array.from(doc.querySelectorAll('input'))
  const secrets = inputs.filter((input) => saysSo(input) || seen.has(input))
  if (secrets.length === 0) return
  // What another field is called too names neither
  const others = new Set(inputs.filter((input) => !secrets.includes(input)).flatMap(namesOf))
  for (const input of secrets) {
    seen.add(input)
    for (const name of namesOf(input)) if (!others.has(name)) names.add(name)
  }
}

/**
 * Remembers the password fields of the page, so that one that shows its password is still known
 * for what it is. It looks before the page reacts to anything the user does.
 */
export function watchSecretFields(win: Window): void {
  seen = new WeakSet()
  names = new Set()
  for (const type of ['pointerdown', 'click', 'focusin', 'keydown', 'input', 'change']) {
    win.addEventListener(type, () => look(win.document), true)
  }
}

export function isSecretField(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false
  const input = el as Input
  if (saysSo(input) || seen.has(input)) return true
  return !NOT_TYPED.test(input.type) && namesOf(input).some((name) => names.has(name))
}

/** What the recorder sends for a changed field: its value, or only a flag for a secret. */
export function fieldValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
): { value: string } | { secret: true } {
  return isSecretField(el) ? { secret: true } : { value: el.value }
}
