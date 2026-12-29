import { isWeakLocator } from '../shared/types/step'
import type { SelectorPick } from './selectorStrategy'

/** A checkbox or radio button: a click changes it, and nothing is typed. */
export const isToggle = (el: Element | null | undefined): el is HTMLInputElement =>
  el instanceof HTMLInputElement && /^(?:checkbox|radio)$/.test(el.type)

// The browser keeps a click on one of these to itself, also inside a label. Chromium does pass on
// one on anything else, [tabindex] included
const INTERACTIVE = 'a[href], button, input, select, textarea'

/** The checkbox or radio button that a click on el, in its label, changes. */
export function toggleOf(el: Element): HTMLInputElement | null {
  const label = el.closest(`label, ${INTERACTIVE}`)
  const control = label instanceof HTMLLabelElement ? label.control : null
  return isToggle(control) ? control : null
}

// Many are hidden behind a drawn one, and a test can't click those
function canBeClicked(el: HTMLInputElement): boolean {
  const { x, y, width, height } = el.getBoundingClientRect()
  if (el.disabled || width <= 1 || height <= 1) return false
  for (let n: Element | null = el; n; n = n.parentElement) {
    if (getComputedStyle(n).opacity === '0') return false
  }
  // Clipped, covered or off the screen: something else is there, or nothing
  return document.elementFromPoint?.(x + width / 2, y + height / 2) === el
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
