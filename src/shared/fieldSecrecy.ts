import { FoundText, mayBeShown, readFound, type ShownText } from './foundText'
import { isSecretStep, isValidSecretName, secretNameOf, withSecretNames } from './secretSteps'
import { TEXT_INPUT } from './locatorSelectors'
import { isSameField, type FieldNames } from './sameField'
import type { ElementTarget, Locator, Step } from './types/step'

const CONTENT_CHECKS = ['textEquals', 'textIncludes', 'valueEquals']
// A selector that itself says so: input[type="password"], [autocomplete="new-password"]
const PASSWORD_SELECTOR = /\b(?:type|autocomplete)\s*=\s*["']?[^"'\]]*password/i

/** What the locator finds by, without the notes about where its words came from */
const findsBy = (locator: Locator | undefined): string | null => {
  if (!locator) return null
  const parts = Object.entries(locator).filter(
    ([key, value]) => key !== 'nameFrom' && key !== 'tag' && value !== undefined
  )
  return JSON.stringify(parts.sort(([a], [b]) => a.localeCompare(b)))
}

/** The recorder writes the selector for the other locators itself: it lists every text field */
const saysPassword = ({ value, locator }: ElementTarget): boolean =>
  (!locator || locator.by === 'css' || locator.by === 'xpath') &&
  PASSWORD_SELECTOR.test(value.replaceAll(TEXT_INPUT, ''))

/**
 * What a value check keeps to say that its field is no password. It holds how the field is found,
 * so it says nothing any more once that is changed, whoever changes it.
 */
export const fieldNote = ({ strategy, value, locator }: ElementTarget): string =>
  JSON.stringify([strategy, value, findsBy(locator)])

/** Whether the step compares what an element holds or says. */
export const isContentCheck = (step: Step): boolean =>
  step.kind === 'assert' && CONTENT_CHECKS.includes(step.check)

// The id or name of the element itself, not of what it is in: a place, a type or a class can be
// that of the next field too
const NAMES_FIELD = /#|[[@](?:id|name|aria-label|data-[\w-]+)=/

/** Whether another field could be found that way as well, on the next page or step of a form */
function saysLittle({ strategy, value, locator, label }: ElementTarget): boolean {
  if (!locator || locator.by === 'css' || locator.by === 'xpath') {
    const last = value.replace(/"[^"]*"|'[^']*'/g, '""').split(/[\s>/]+/)
    return ['css', 'xpath'].includes(strategy) && !NAMES_FIELD.test(last[last.length - 1])
  }
  if (locator.by === 'testId') return locator.attribute === 'placeholder'
  // A field without a label is named by its placeholder, and so is its step
  return locator.by === 'role' && locator.nameFrom === 'other' && locator.name === label
}

/** What a field can be known by again, though it is found another way once it shows its password */
export function signsOf(target: ElementTarget): FieldNames[] {
  const { strategy, value, locator, label, os } = target
  // Two screens of an app can have different fields in one place
  const isPlace = !!os && (!locator || locator.by === 'xpath')
  if (isPlace) return label ? [{ place: JSON.stringify([value, label]) }] : []
  if (!os && saysLittle(target)) return []
  const found = findsBy(locator)
  const called: FieldNames = label ? { called: label } : {}
  return [
    ...(os ? [] : [{ selector: `${strategy} ${value}`, ...called }]),
    ...(found ? [{ found, ...called }] : [])
  ]
}

const isSameTarget = (a: ElementTarget, b: ElementTarget): boolean =>
  signsOf(a).some((names) => signsOf(b).some((others) => isSameField(names, others)))

/** Whether the step is known to be about a password field: the test types a password there. */
export function isAboutSecret(step: Step, steps: Step[]): boolean {
  if (isSecretStep(step)) return true
  const element = 'element' in step ? step.element : undefined
  if (!element) return false
  return (
    saysPassword(element) ||
    steps.some((other) => isSecretStep(other) && isSameTarget(other.element, element))
  )
}

/**
 * Whether what the check found may be shown. A field's value only when the recorder saw that the
 * field is no password: a test can have such a check from before Raider looked.
 */
export function mayShowFound(step: Step, steps: Step[], isValue: boolean): boolean {
  if (isAboutSecret(step, steps)) return false
  if (!isValue && !(step.kind === 'assert' && step.check === 'valueEquals')) return true
  return step.kind === 'assert' && !!step.element && step.plainField === fieldNote(step.element)
}

/** Whether a check would pass, which tells nothing else of what was found */
export function saysExpected(found: FoundText, expected: string, isPart: boolean): boolean {
  const text = readFound(found)
  return isPart ? text.includes(expected) : text === expected
}

/**
 * For what the app's makers wrote or the phone works out, such as an id or a position. It is never
 * compared with passwords: "password-input" would be hidden for the password "password".
 */
export const notTyped = (text: string): ShownText => mayBeShown(text)

// A shorter password, such as "test", is also part of many ordinary words
const MIN_PART = 8

/** What is in the password fields of a screen, whoever typed it there */
export interface OnScreen {
  inFields?: FoundText[]
  /** In the field that this text belongs to: then a part of the text is enough, however short */
  around?: FoundText[]
}

/**
 * What a recording knows of its test's passwords: the fields they are typed into, and what was
 * typed. It is in memory only, never saved, logged or sent anywhere, and gone with the recording.
 */
export class KnownSecrets {
  private readonly fields = new Map<string, FieldNames>()
  private readonly secrets = new Set<string>()
  private readonly plain = new Set<string>()

  /** The steps that the recording goes on from, and the variables their passwords come from */
  addSteps(steps: Step[], env: Record<string, string | undefined>): void {
    for (const step of withSecretNames(steps)) {
      if (step.kind !== 'type') continue
      if (!isSecretStep(step)) this.addPlain(step.text)
      else {
        const name = secretNameOf(step)
        this.addField(signsOf(step.element), isValidSecretName(name) ? env[name] : undefined)
      }
    }
  }

  /** `held`: what was typed there, or what the field was found to show */
  addField(signs: FieldNames[], held?: string | FoundText): void {
    for (const names of signs) this.fields.set(JSON.stringify(names), names)
    const secret = held instanceof FoundText ? readFound(held) : held
    if (secret) this.secrets.add(secret)
  }

  /** Typed for all to see. A demo's user and password can be the same word, which is no secret. */
  addPlain(text: string): void {
    this.plain.add(text)
  }

  get hasFields(): boolean {
    return this.fields.size > 0
  }

  isField(signs: FieldNames[]): boolean {
    const fields = [...this.fields.values()]
    return signs.some((names) => fields.some((field) => isSameField(field, names)))
  }

  /** Whether this is a password that was typed, and not only text with it, as an address can be */
  isSecret(text: string): boolean {
    return [...this.secrets].some(
      (secret) => !this.plain.has(secret) && text.trim() === secret.trim()
    )
  }

  /**
   * What was found in an element, to fill in a check with; null when it is or could be a password,
   * and then nothing that is in the element can be checked.
   */
  toCheck(found: FoundText, isSecret: boolean, on?: OnScreen): ShownText | null {
    const text = readFound(found).trim()
    return isSecret || this.hasSecret(text, on) ? null : mayBeShown(text)
  }

  /**
   * The same for showing what an element says, unchanged or cut. What decides is all of it: a cut
   * could leave a part of a password.
   */
  toShow(
    found: FoundText,
    isSecret: boolean,
    on?: OnScreen,
    cut: (text: string) => string = (text) => text
  ): ShownText | null {
    const text = readFound(found)
    return isSecret || this.hasSecret(text.trim(), on) ? null : mayBeShown(cut(text))
  }

  /** Changes whenever more is known, so that what was decided before has to be decided again */
  get size(): number {
    return this.fields.size + this.secrets.size + this.plain.size
  }

  private hasSecret(text: string, { inFields = [], around = [] }: OnScreen = {}): boolean {
    const isIn = (secret: string): boolean =>
      !this.plain.has(secret) &&
      (text === secret.trim() || (secret.length >= MIN_PART && text.includes(secret)))
    return (
      [...this.secrets].some(isIn) ||
      inFields.some((secret) => isIn(readFound(secret))) ||
      around.some((secret) => text.includes(readFound(secret)))
    )
  }
}
