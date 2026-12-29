import type { MobileOs } from './mobile'
import type { MobileDirection } from './mobileScreen'
import { isInnerRole } from '../locatorSelectors'

export type Strategy = 'id' | 'css' | 'xpath'

/** The table row or list item a step looks inside, known by a text it shows. */
export interface RowContainer {
  role: 'row' | 'listitem'
  text: string
}

/** How an element is found inside its row; a role without a name is the only one of that role. */
export type InnerLocator =
  | { by: 'role'; role: string; name?: string }
  | { by: 'testId'; attribute: string; value: string }
  | { by: 'text'; text: string }

/** A semantic way to find an element, richer than the strategy/value pair. */
export type Locator =
  // nameFrom: where the name came from; tag: the element's lowercase tagName. Both are kept
  // for future readable forms; nothing reads them today.
  | {
      by: 'role'
      role: string
      name: string
      nameFrom?: 'content' | 'aria-label' | 'other'
      tag?: string
    }
  | { by: 'label'; text: string }
  | { by: 'testId'; attribute: string; value: string }
  | { by: 'text'; text: string }
  | { by: 'id'; value: string }
  | { by: 'css'; value: string; positional: boolean }
  | { by: 'xpath'; value: string }
  // The next three are for a phone's screen, and need the target's `os`
  | { by: 'accessibilityId'; value: string }
  /** Android only */
  | { by: 'resourceId'; value: string }
  /** The exact words shown; `type` is the element's type, when the words alone aren't enough */
  | { by: 'mobileText'; text: string; type?: string }
  // inner null: the row or list item itself
  | { by: 'within'; container: RowContainer; inner: InnerLocator | null }

export interface ElementTarget {
  strategy: Strategy
  value: string
  label?: string // human name, e.g. 'Login button' (from innerText/aria-label)
  ref?: { page: string; name: string }
  locator?: Locator // semantic locator the recorder captured; strategy/value stay as the fallback
  /** Set for an element of a phone's screen: which system it was recorded on */
  os?: MobileOs
  region?: boolean // a layout element with no words of its own: the step says "an empty area"
}

export type AssertKind =
  | 'displayed'
  | 'notDisplayed'
  | 'enabled'
  | 'checked'
  | 'textEquals'
  | 'textIncludes'
  | 'valueEquals'
  | 'titleEquals'
  | 'urlIncludes'

export type Step =
  | { id: string; kind: 'navigate'; url: string }
  | { id: string; kind: 'click'; element: ElementTarget }
  // A secret step (a password field) never holds its value: text is '' and the value
  // comes from the environment variable secretName (RAIDER_SECRET_<n> unless renamed)
  | {
      id: string
      kind: 'type'
      element: ElementTarget
      text: string
      secret?: true
      secretName?: string
    }
  | { id: string; kind: 'pressKey'; element: ElementTarget; key: string }
  | { id: string; kind: 'wait'; element: ElementTarget; until: 'visible' | 'hidden' | 'enabled' }
  | {
      id: string
      kind: 'assert'
      check: AssertKind
      element?: ElementTarget
      expected?: string
      /** For a value check: the recorder saw that the field is no password */
      plainField?: true
    }
  | { id: string; kind: 'switchFrame'; element?: ElementTarget }
  | { id: string; kind: 'custom'; code: string }
  // The last four are for a phone only
  | { id: string; kind: 'openApp'; os: MobileOs }
  /**
   * `closesKeyboard`, also below: Android swipes right across an open keyboard, which types.
   * `element` is what is swiped; without one the whole screen (iOS only)
   */
  | {
      id: string
      kind: 'swipe'
      os: MobileOs
      direction: MobileDirection
      element?: ElementTarget
      closesKeyboard?: true
    }
  /** `container` is the list that is scrolled on Android; without one the first on the screen */
  | {
      id: string
      kind: 'scrollTo'
      element: ElementTarget
      container?: ElementTarget
      closesKeyboard?: true
    }
  | { id: string; kind: 'back' }

const STRATEGIES = ['id', 'css', 'xpath']
/**
 * The variables a secret step may read: RAIDER_SECRET_ then capitals, digits and _.
 * Only these, so a shared test can't read a real credential (GITHUB_TOKEN, or the
 * Hideout client's RAIDER_TOKEN) and type it into a page.
 */
export const SECRET_NAME = /^RAIDER_SECRET_[A-Z0-9_]+$/
const WAIT_UNTIL = ['visible', 'hidden', 'enabled']
const ASSERT_KINDS: AssertKind[] = [
  'displayed',
  'notDisplayed',
  'enabled',
  'checked',
  'textEquals',
  'textIncludes',
  'valueEquals',
  'titleEquals',
  'urlIncludes'
]

const NEEDS_ELEMENT: AssertKind[] = [
  'displayed',
  'notDisplayed',
  'enabled',
  'checked',
  'textEquals',
  'textIncludes',
  'valueEquals'
]
const NEEDS_EXPECTED: AssertKind[] = [
  'textEquals',
  'textIncludes',
  'valueEquals',
  'titleEquals',
  'urlIncludes'
]

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isStr = (v: unknown): v is string => typeof v === 'string'

const isNonEmpty = (v: unknown): v is string => isStr(v) && v !== ''

const NAME_SOURCES = ['content', 'aria-label', 'other']

export const ROW_TEXT_MAX = 80

// The text is kept as the picker writes it: one line, single spaces, nothing around it
const isRowContainer = (v: unknown): v is RowContainer =>
  isObj(v) &&
  (v.role === 'row' || v.role === 'listitem') &&
  isNonEmpty(v.text) &&
  v.text.length <= ROW_TEXT_MAX &&
  v.text === v.text.replace(/\s+/g, ' ').trim()

function isInnerLocator(v: unknown): v is InnerLocator {
  if (!isObj(v)) return false
  if (v.by === 'role') {
    return isStr(v.role) && isInnerRole(v.role) && (v.name === undefined || isNonEmpty(v.name))
  }
  return (v.by === 'testId' || v.by === 'text') && isLocator(v)
}

export function isLocator(v: unknown): v is Locator {
  if (!isObj(v)) return false
  switch (v.by) {
    case 'role':
      return (
        isNonEmpty(v.role) &&
        isNonEmpty(v.name) &&
        (v.nameFrom === undefined || NAME_SOURCES.includes(v.nameFrom as string)) &&
        (v.tag === undefined || isNonEmpty(v.tag))
      )
    case 'label':
    case 'text':
      return isNonEmpty(v.text)
    case 'testId':
      return isNonEmpty(v.attribute) && isNonEmpty(v.value)
    case 'id':
    case 'xpath':
    case 'accessibilityId':
    case 'resourceId':
      return isNonEmpty(v.value)
    case 'mobileText':
      return isNonEmpty(v.text) && (v.type === undefined || isNonEmpty(v.type))
    case 'css':
      return isNonEmpty(v.value) && typeof v.positional === 'boolean'
    case 'within':
      return isRowContainer(v.container) && (v.inner === null || isInnerLocator(v.inner))
    default:
      return false
  }
}

/** True for locators that break when the page layout shifts: positional css and xpath. */
export function isWeakLocator(l: Locator | undefined): boolean {
  return l !== undefined && (l.by === 'xpath' || (l.by === 'css' && l.positional))
}

const MOBILE_LOCATORS: Array<Locator['by']> = ['accessibilityId', 'resourceId', 'mobileText']
const DIRECTIONS = ['up', 'down', 'left', 'right']

const isOs = (v: unknown): v is MobileOs => v === 'ios' || v === 'android'

function isElementTarget(v: unknown): v is ElementTarget {
  if (!isObj(v)) return false
  if (!isStr(v.strategy) || !STRATEGIES.includes(v.strategy) || !isStr(v.value)) return false
  if (v.label !== undefined && !isStr(v.label)) return false
  if (v.ref !== undefined && !(isObj(v.ref) && isStr(v.ref.page) && isStr(v.ref.name))) return false
  if (v.locator !== undefined && !isLocator(v.locator)) return false
  if (v.region !== undefined && typeof v.region !== 'boolean') return false
  if (v.os !== undefined && !isOs(v.os)) return false
  const by = v.locator?.by
  if (by === undefined || by === 'xpath') return true
  // A phone's locators mean nothing on a page, and the other way round
  if (by === 'resourceId' && v.os !== 'android') return false
  return MOBILE_LOCATORS.includes(by) === (v.os !== undefined)
}

const isClosingKeyboard = (value: unknown, os: unknown): boolean =>
  value === undefined || (value === true && os === 'android')
const isOptionalElement = (v: unknown): v is ElementTarget | undefined => v === undefined || isElementTarget(v)

export function isStep(value: unknown): value is Step {
  if (!isObj(value) || !isStr(value.id)) return false
  switch (value.kind) {
    case 'navigate':
      return isStr(value.url)
    case 'click':
      return isElementTarget(value.element)
    case 'type':
      if (value.secret !== undefined && !(value.secret === true && value.text === '')) return false
      if (
        value.secretName !== undefined &&
        !(value.secret === true && isStr(value.secretName) && SECRET_NAME.test(value.secretName))
      )
        return false
      return isElementTarget(value.element) && isStr(value.text)
    case 'pressKey':
      return isElementTarget(value.element) && isStr(value.key)
    case 'wait':
      return (
        isElementTarget(value.element) && isStr(value.until) && WAIT_UNTIL.includes(value.until)
      )
    case 'assert': {
      if (!isStr(value.check) || !(ASSERT_KINDS as string[]).includes(value.check)) return false
      const check = value.check as AssertKind
      if (!isOptionalElement(value.element)) return false
      if (value.expected !== undefined && !isStr(value.expected)) return false
      if (value.plainField !== undefined && value.plainField !== true) return false
      if (NEEDS_ELEMENT.includes(check) && value.element === undefined) return false
      if (NEEDS_EXPECTED.includes(check) && value.expected === undefined) return false
      return true
    }
    case 'switchFrame':
      return isOptionalElement(value.element)
    case 'custom':
      return isStr(value.code)
    case 'openApp':
      return isOs(value.os)
    case 'swipe':
      return (
        isClosingKeyboard(value.closesKeyboard, value.os) &&
        isOs(value.os) &&
        DIRECTIONS.includes(value.direction as string) &&
        isOptionalElement(value.element) &&
        // An Android swipe over the whole screen starts at its edge, which leaves the app
        (value.element === undefined ? value.os === 'ios' : value.element.os === value.os)
      )
    case 'scrollTo':
      return (
        isElementTarget(value.element) &&
        isClosingKeyboard(value.closesKeyboard, value.element.os) &&
        value.element.os !== undefined &&
        isOptionalElement(value.container) &&
        (value.container === undefined ||
          (value.container.os === 'android' && value.element.os === 'android'))
      )
    case 'back':
      return true
    default:
      return false
  }
}

/**
 * The system a step was recorded on: null for a website's step, undefined for one that fits
 * both (custom code). Going back is Android's.
 */
export function stepOs(step: Step): MobileOs | null | undefined {
  switch (step.kind) {
    case 'custom':
      return undefined
    case 'openApp':
    case 'swipe':
      return step.os
    case 'back':
      return 'android'
    default:
      return ('element' in step && step.element?.os) || null
  }
}

/**
 * The system a test's steps were recorded on: null for a website, undefined when no step says
 * (custom code only, or none at all).
 */
export const testOs = (steps: Step[]): MobileOs | null | undefined =>
  steps.map(stepOs).find((os) => os !== undefined)

/** Whether a project of this kind can run the steps: an app on a phone, or a website */
export const stepsFitProject = (steps: Step[], automation: 'selenium' | 'appium'): boolean =>
  stepsFitTogether(steps) &&
  steps.every((step) => {
    const os = stepOs(step)
    return os === undefined || (os !== null) === (automation === 'appium')
  })

/** Whether all steps can run in one test: a website's and a phone's can't, nor two phones' */
export function stepsFitTogether(steps: Step[]): boolean {
  const systems = new Set(steps.map(stepOs).filter((os) => os !== undefined))
  return systems.size <= 1
}
