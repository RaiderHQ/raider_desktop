import type { AssertKind, ElementTarget, Step } from './types/step'

const VALUE_CHECKS = ['textEquals', 'textIncludes', 'valueEquals', 'titleEquals', 'urlIncludes']

/** The one value of a step a user may correct: typed text, an expected value or a URL. */
export function editableValue(step: Step): string | null {
  if (step.kind === 'type') return step.secret ? null : step.text
  if (step.kind === 'assert')
    return VALUE_CHECKS.includes(step.check) ? (step.expected ?? '') : null
  if (step.kind === 'navigate') return step.url
  return null
}

/** The step with its editable value replaced; any other step comes back as it was. */
export function withValue(step: Step, value: string): Step {
  if (editableValue(step) === null) return step
  if (step.kind === 'type') return { ...step, text: value }
  if (step.kind === 'assert') return { ...step, expected: value }
  if (step.kind === 'navigate') return { ...step, url: value }
  return step
}

export const plainText = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether an element showing the expected text of a check can be found by `text`. */
export function agreesWith(check: AssertKind, expected: string, text: string): boolean {
  const want = plainText(expected)
  return check === 'textEquals' ? plainText(text) === want : plainText(text).includes(want)
}

/** Whether an element known to be found by its own text still is once it shows the expected one. */
export function findsByOwnText(el: ElementTarget, check: AssertKind, expected: string): boolean {
  const l = el.locator
  const by = l?.by === 'within' ? l.inner : l
  if (by?.by === 'text' || by?.by === 'mobileText') return agreesWith(check, expected, by.text)
  if (by?.by === 'role' && by.name !== undefined) return agreesWith(check, expected, by.name)
  if (l?.by !== 'within') return true
  // The row's text is part of the element's
  return plainText(expected).toLowerCase().includes(l.container.text.toLowerCase())
}

type AssertStep = Extract<Step, { kind: 'assert' }>

export const isTextCheck = (step: Step): step is AssertStep & { element: ElementTarget } =>
  step.kind === 'assert' && /^text(?:Equals|Includes)$/.test(step.check) && !!step.element

/** False for a text check that finds its element by another text than the one it would expect. */
export function findsWithValue(step: Step, value: string): boolean {
  if (!isTextCheck(step)) return true
  const { element, check, expected = '' } = step
  const l = element.locator
  const by = l?.by === 'within' ? l.inner : l
  if (by?.by === 'role' && by.name !== undefined) {
    const from = 'nameFrom' in by ? by.nameFrom : undefined
    // A row step isn't told; the check was made with the element's text, so compare with that
    const isText = from ? from === 'content' : !!expected && agreesWith(check, expected, by.name)
    if (!isText) return true
  } else if (by?.by !== 'text' && by?.by !== 'mobileText') return true
  return findsByOwnText(element, check, value)
}

/** Whether the step runs inside a frame: the last frame switch before it picked one. */
export function isInsideFrame(steps: Step[], index: number): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const step = steps[i]
    if (step.kind === 'switchFrame') return step.element !== undefined
  }
  return false
}

/** Whether the step's element can be picked again on the page. */
export function canRePick(steps: Step[], index: number): boolean {
  const step = steps[index]
  return !!step && 'element' in step && !!step.element && !isInsideFrame(steps, index)
}
