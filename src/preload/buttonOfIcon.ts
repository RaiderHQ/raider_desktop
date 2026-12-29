import { isWeakLocator } from '../shared/types/step'
import type { SelectorPick } from './selectorStrategy'

const BUTTON = 'button, a[href], [role="button"], [role="link"]'
// These do something of their own when clicked, which a click on the button around them doesn't
const OTHER_CONTROL = 'input, select, textarea, label, summary, [contenteditable]'

/** The button or link that a click on el presses, when it can be pressed instead of el. */
function buttonAround(el: Element): Element | null {
  const button = el.closest(`${BUTTON}, ${OTHER_CONTROL}`)
  if (!button || button === el || !button.matches(BUTTON)) return null
  // Replay presses it with click(), which a disabled button ignores and a drawn one doesn't have
  return button instanceof HTMLElement && !button.matches(':disabled') ? button : null
}

/**
 * The element to record for a click on `target`, with its pick. An icon in a button (a path of
 * its svg, an empty <i>) has nothing to be found by but its position, so the button is recorded
 * instead when that is found by something better.
 */
export function pressed(
  target: Element,
  pickFor: (el: Element) => SelectorPick
): { el: Element; pick: SelectorPick } {
  const pick = pickFor(target)
  if (!isWeakLocator(pick.locator)) return { el: target, pick }
  const button = buttonAround(target)
  const instead = button && pickFor(button)
  return button && instead?.locator && !isWeakLocator(instead.locator)
    ? { el: button, pick: instead }
    : { el: target, pick }
}
