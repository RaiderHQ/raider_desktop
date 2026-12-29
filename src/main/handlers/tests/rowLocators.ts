import type { ElementTarget, Step } from '../../../shared/types/step'

function plainTarget(element: ElementTarget): ElementTarget {
  if (element.locator?.by !== 'within') return element
  const rest = { ...element }
  delete rest.locator
  // An imported file may claim any fallback; one that isn't XPath stands without a locator
  return rest.strategy === 'xpath' && rest.value
    ? { ...rest, locator: { by: 'xpath', value: rest.value } }
    : rest
}

/**
 * The steps with every row locator replaced by its XPath fallback, for a project whose
 * ruby_raider can't find a row by its text (before 4.3, or of unknown version).
 */
export const withoutRowLocators = (steps: Step[]): Step[] =>
  steps.map((step) =>
    'element' in step && step.element?.locator?.by === 'within'
      ? ({ ...step, element: plainTarget(step.element) } as Step)
      : step
  )
