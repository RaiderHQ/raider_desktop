import { ipcRenderer } from 'electron'

import {
  DEFAULT_PRIORITIES,
  DEFAULT_TEST_ID_ATTRIBUTE,
  getPrioritizedSelector,
  isRegion,
  withoutText,
  type SelectorPick
} from './selectorStrategy'
import { fieldValue, watchSecretFields } from './secretField'
import { assertionFields } from './assertionFields'
import { installPickMode } from './pickMode'
import { installFieldPicks } from './fieldPicks'
import { pressed } from './buttonOfIcon'
import { isToggle, toggleOf, toggleToClick } from './toggles'

// Before everything else that listens, and may keep an event from the others
watchSecretFields(window)

// Events fired before the IPC call resolves use the defaults.
let selectorPriorities: string[] = DEFAULT_PRIORITIES
let testIdAttribute = DEFAULT_TEST_ID_ATTRIBUTE
// Only once the project is known to run a ruby_raider that finds rows by their text
let rowLocators = false

ipcRenderer
  .invoke('get-selector-priority')
  .then((config: unknown) => {
    if (typeof config !== 'object' || config === null) return
    const {
      selectorPriority,
      testIdAttribute: attribute,
      rowLocators: rows
    } = config as Record<string, unknown>
    if (Array.isArray(selectorPriority) && selectorPriority.length > 0) {
      selectorPriorities = selectorPriority.filter((p): p is string => typeof p === 'string')
    }
    if (typeof attribute === 'string' && attribute) testIdAttribute = attribute
    rowLocators = rows === true
  })
  .catch(() => {
    // keep defaults
  })

// Fallbacks for naming an element when it has no visible text (e.g. inputs)
function labelHints(el: Element): { ariaLabel?: string; placeholder?: string } {
  return {
    ariaLabel: el.getAttribute('aria-label') ?? undefined,
    placeholder: el.getAttribute('placeholder') ?? undefined
  }
}

// Installed before the recorder's listeners; while picking, they never see the page's events
// A region of the page is not named by the text of the things inside it (D16)
const textOf = (el: Element): string =>
  isRegion(el) ? '' : ((el as HTMLElement).innerText || '').slice(0, 200)

// A check is about the very element picked; a step goes on what a click there presses
let pickingForCheck = false
const pickMode = installPickMode(window, ipcRenderer.send.bind(ipcRenderer), (target) => {
  const { el, pick } = pickingForCheck
    ? { el: target, pick: fieldPicks.pickNow(target, false) }
    : pressed(target, (el) => fieldPicks.pickNow(el, true))
  const plain = pickingForCheck
    ? pick.plain
    : withoutText(el, pick, selectorPriorities, testIdAttribute)
  return { ...pick, plain, innerText: textOf(el), ...labelHints(el), ...assertionFields(el) }
})
// After pick mode's listeners, so a blocked event is not looked at
const fieldPicks = installFieldPicks(
  window,
  (el, rows) => getPrioritizedSelector(el, selectorPriorities, testIdAttribute, rows),
  () => rowLocators
)
ipcRenderer.on('recorder-pick-mode', (_event, on: unknown, purpose: unknown) => {
  pickingForCheck = purpose === 'assert'
  pickMode.setPicking(on === true)
})

// The checkbox or radio button whose label was just clicked: the browser clicks it too, at once
let clickedByLabel: Element | null = null

document.addEventListener(
  'click',
  (event) => {
    const clicked = event.target as Element
    if (clicked.tagName === 'HTML') return
    // Two steps would toggle it twice
    if (clicked === clickedByLabel) {
      clickedByLabel = null
      return
    }
    const toggle = toggleOf(clicked)
    if (toggle) {
      clickedByLabel = toggle
      setTimeout(() => (clickedByLabel = null))
    }

    const clickOn = (el: Element): SelectorPick => fieldPicks.clickOn(el)
    const { el: target, pick } =
      (toggle && toggleToClick(clicked, toggle, clickOn)) ?? pressed(clicked, clickOn)
    const { selector, strategy, locator } = pick
    const rect = target.getBoundingClientRect()
    ipcRenderer.send('recorder-event', {
      action: 'click',
      selector,
      strategy,
      locator,
      tagName: target.tagName,
      pageUrl: window.location.href,
      innerText: textOf(target),
      ...labelHints(target),
      // A page region, so the step can say "an empty area" rather than "this element"
      region: isRegion(target),
      boundingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    })
  },
  true
)

document.addEventListener(
  'change',
  (event) => {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
      const { selector, strategy, locator } = fieldPicks.pickFor(target)
      fieldPicks.recorded(target)
      // Its click is a step already, and there is nothing to type
      if (isToggle(target)) return
      const rect = target.getBoundingClientRect()
      ipcRenderer.send('recorder-event', {
        action: 'type',
        selector,
        strategy,
        locator,
        tagName: target.tagName,
        // A password's value never leaves the page; the step reads it from the environment
        ...fieldValue(target),
        pageUrl: window.location.href,
        innerText: (target.innerText || '').slice(0, 200),
        ...labelHints(target),
        boundingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      })
    }
  },
  true
)

document.addEventListener(
  'keydown',
  (event) => {
    const key = event.key
    const recordableKeys = [
      'Enter',
      'Tab',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Escape'
    ]

    if (recordableKeys.includes(key)) {
      const target = event.target as HTMLElement
      if (target) {
        const { selector, strategy, locator } = fieldPicks.pickFor(target)
        const rect = target.getBoundingClientRect()
        ipcRenderer.send('recorder-event', {
          action: 'sendKeys',
          selector,
          strategy,
          locator,
          tagName: target.tagName,
          value: key,
          pageUrl: window.location.href,
          innerText: (target.innerText || '').slice(0, 200),
          ...labelHints(target),
          boundingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        })
      }
    }
  },
  true
)

document.addEventListener(
  'contextmenu',
  (event) => {
    event.preventDefault()
    const target = event.target as HTMLElement
    if (target) {
      const { selector, strategy, locator, plain } = fieldPicks.pickNow(target, false)
      ipcRenderer.send('show-assertion-context-menu', {
        selector,
        strategy,
        locator,
        plain,
        ...labelHints(target),
        ...assertionFields(target)
      })
    }
  },
  true
)
