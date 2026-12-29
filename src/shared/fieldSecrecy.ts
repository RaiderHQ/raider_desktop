import { isSecretStep } from './secretSteps'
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
