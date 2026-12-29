import { isWeakLocator } from '../shared/types/step'
import type { SelectorPick } from './selectorStrategy'

const BUTTON = 'button, a[href], [role="button"], [role="link"]'
// These do something of their own when clicked, which a click on the button around them doesn't
const OTHER_CONTROL =
  'input, select, textarea, label, summary, a, audio, video, [contenteditable], ' +
  '[role]:not([role=""], [role="img" i], [role="presentation" i], [role="none" i]), ' +
  '[tabindex], [onclick]'
const NOT_SHOWN = 'br, wbr, script, style, template, noscript'

/** A text for screen readers only: clipped to a box of a pixel. */
function isClipped(el: Element, { overflow, width, height }: CSSStyleDeclaration): boolean {
  const box = el.getBoundingClientRect()
  return (
    !!el.textContent?.trim() &&
    /hidden|clip/.test(overflow) &&
    Math.max(parseFloat(width), parseFloat(height), box.width, box.height) <= 1
  )
}

/** How many pictures el shows; more than any icon has when it shows a text, or can't be told. */
function graphics(el: Element): number {
  if (el.matches(NOT_SHOWN)) return 0
  const style = getComputedStyle(el)
  if (style.display === 'none' || isClipped(el, style)) return 0
  if (el.localName === 'svg') return 1
  if (el.shadowRoot) return Infinity
  let count = 0
  for (const node of Array.from(el.childNodes)) {
    if (node instanceof Element) count += graphics(node)
    else if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim()) return Infinity
    if (count > 1) return count
  }
  // An empty element is drawn by its styles, as icon fonts do
  return el.childElementCount === 0 ? 1 : count
}

/** The button or link that a click on el presses, when it can be pressed instead of el. */
function buttonAround(el: Element): Element | null {
  const button = el.closest(`${BUTTON}, ${OTHER_CONTROL}`)
  if (!button || button === el || !button.matches(BUTTON)) return null
  // Replay presses it with click(), which a disabled button ignores and a drawn one doesn't have
  if (!(button instanceof HTMLElement) || button.matches(':disabled')) return null
  // A card or a chip may hold other things to click, whose handlers can't be seen from here. Only
  // one that is nothing but an icon is sure to be what was pressed; a real button holds no others
  return button.localName === 'button' || graphics(button) === 1 ? button : null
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
