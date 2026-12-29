import { mayBeShown, readFound, type FoundText, type ShownText } from './foundText'
import { isSecretStep, isValidSecretName, secretNameOf, withSecretNames } from './secretSteps'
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

const isSameElement = (a: ElementTarget, b: ElementTarget): boolean =>
  (a.strategy === b.strategy && a.value === b.value) ||
  (findsBy(a.locator) !== null && findsBy(a.locator) === findsBy(b.locator))

/**
 * What a value check keeps to say that its field is no password. It holds how the field is found,
 * so it says nothing any more once that is changed, whoever changes it.
 */
export const fieldNote = ({ strategy, value, locator }: ElementTarget): string =>
  JSON.stringify([strategy, value, findsBy(locator)])

/** Whether the step compares what an element holds or says. */
export const isContentCheck = (step: Step): boolean =>
  step.kind === 'assert' && CONTENT_CHECKS.includes(step.check)

/** Whether the step is known to be about a password field: the test types a password there. */
export function isAboutSecret(step: Step, steps: Step[]): boolean {
  if (isSecretStep(step)) return true
  const element = 'element' in step ? step.element : undefined
  if (!element) return false
  return (
    PASSWORD_SELECTOR.test(element.value) ||
    steps.some((other) => isSecretStep(other) && isSameElement(other.element, element))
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

/** What a field can be known by again, though it is found another way once it shows its password */
export const signsOf = ({ strategy, value, locator, label, os }: ElementTarget): string[] => {
  const found = findsBy(locator)
  // Two screens of an app can have different fields in one place
  const isPlace = !!os && (!locator || locator.by === 'xpath')
  if (isPlace) return label ? [JSON.stringify([value, label])] : []
  return [...(os ? [] : [`${strategy} ${value}`]), ...(found ? [found] : [])]
}

// A shorter password, such as "test", is also part of many ordinary words
const MIN_PART = 8

/**
 * What a recording knows of its test's passwords: the fields they are typed into, and what was
 * typed. It is in memory only, never saved, logged or sent anywhere, and gone with the recording.
 */
export class KnownSecrets {
  private readonly signs = new Set<string>()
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

  addField(signs: string[], typed?: string): void {
    signs.forEach((sign) => this.signs.add(sign))
    if (typed) this.secrets.add(typed)
  }

  /** Typed for all to see. A demo's user and password can be the same word, which is no secret. */
  addPlain(text: string): void {
    this.plain.add(text)
  }

  isField(signs: string[]): boolean {
    return signs.some((sign) => this.signs.has(sign))
  }

  /**
   * What was found in an element, to fill in a check with; null when it is or could be a password,
   * and then nothing that is in the element can be checked.
   */
  toCheck(found: FoundText, isSecret: boolean): ShownText | null {
    const text = readFound(found).trim()
    return isSecret || this.hasSecret(text) ? null : mayBeShown(text)
  }

  private hasSecret(text: string): boolean {
    return [...this.secrets].some(
      (secret) =>
        !this.plain.has(secret) &&
        (text === secret.trim() || (secret.length >= MIN_PART && text.includes(secret)))
    )
  }
}
