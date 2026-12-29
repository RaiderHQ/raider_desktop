import type { AssertKind, ElementTarget, Step } from '@shared/types/step'
import type { PendingAssertion } from '@shared/types/pendingAssertion'

// Page-level checks read the browser, not an element
const PAGE_CHECKS: AssertKind[] = ['titleEquals', 'urlIncludes']

/** Builds an assert Step from the assertion menu (plus the modal's text, when it asks for one). */
export function buildAssertionStep(
  kind: AssertKind,
  element: ElementTarget | undefined,
  expected?: string
): Step {
  return {
    id: crypto.randomUUID(),
    kind: 'assert',
    check: kind,
    ...(element && !PAGE_CHECKS.includes(kind) ? { element } : {}),
    ...(expected !== undefined ? { expected } : {})
  }
}

const plainText = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether a row locator can find the element once it shows the expected text. */
function findsExpected(info: PendingAssertion, expected: string): boolean {
  const l = info.element?.locator
  if (l?.by !== 'within') return true
  const exactly = info.pendingAssertion === 'textEquals'
  const want = plainText(expected)
  const agrees = (text: string): boolean => (exactly ? text === want : text.includes(want))
  if (agrees(plainText(info.text))) return true
  if (l.inner?.by === 'text') return agrees(l.inner.text)
  if (l.inner?.by === 'role' && l.inner.name !== undefined) return agrees(l.inner.name)
  // The row's text is part of the element's
  return want.toLowerCase().includes(l.container.text.toLowerCase())
}

/**
 * The step of an assertion once its expected text is known. An element found by its own text
 * can't be checked for another one, so that check finds it the way it would be without rows.
 */
export function pendingAssertionStep(info: PendingAssertion, expected: string): Step {
  const usePlain = info.plainElement && !findsExpected(info, expected)
  return buildAssertionStep(
    info.pendingAssertion,
    usePlain ? info.plainElement : info.element,
    expected
  )
}

const MODAL_TYPES: Partial<Record<AssertKind, string>> = {
  textEquals: 'text',
  textIncludes: 'text-includes',
  valueEquals: 'value',
  titleEquals: 'page-title',
  urlIncludes: 'page-url'
}

/** The AssertionTextModal copy (title, message, label) for an assertion that needs text. */
export const assertionModalType = (kind: AssertKind): string => MODAL_TYPES[kind] ?? 'text'
