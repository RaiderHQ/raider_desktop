import { isWeakLocator } from '../shared/types/step'
import type { SelectorPick } from './selectorStrategy'

/** A checkbox or radio button: a click changes it, and nothing is typed. */
export const isToggle = (el: Element | null | undefined): el is HTMLInputElement =>
  el instanceof HTMLInputElement && /^(?:checkbox|radio)$/.test(el.type)

/** The checkbox or radio button that a click on el, in its label, changes. */
export function toggleOf(el: Element): HTMLInputElement | null {
  const control = el.closest('label')?.control
  return isToggle(control) && control !== el ? control : null
}

// Many are hidden behind a drawn one, and a test can't click those
function canBeClicked(el: HTMLInputElement): boolean {
  const { width, height } = el.getBoundingClientRect()
  const { opacity, visibility } = getComputedStyle(el)
  return width > 1 && height > 1 && opacity !== '0' && visibility !== 'hidden' && !el.disabled
}

/** The toggle with its pick, when a click on its label would be found by its position only. */
export function toggleToClick(
  clicked: Element,
  toggle: HTMLInputElement,
  pickFor: (el: Element) => SelectorPick
): { el: Element; pick: SelectorPick } | null {
  if (!canBeClicked(toggle) || !isWeakLocator(pickFor(clicked).locator)) return null
  const pick = pickFor(toggle)
  return isWeakLocator(pick.locator) ? null : { el: toggle, pick }
}
