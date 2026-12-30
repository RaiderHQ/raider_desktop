import type { ElementTarget } from './step'

/**
 * What picking is for: a new element for a step, for one that checks something, for one that checks
 * what it says or holds, for one that checks whether it is enabled, or a new check
 */
export type PickPurpose = 'repick' | 'repickCheck' | 'repickText' | 'repickEnabled' | 'assert'

/** What the recorder preload sends for the element the user picked */
export interface PickCandidate {
  selector: string
  strategy: string
  locator?: unknown
  /** The pick to use when the element is to show another text than the one it is found by */
  plain?: unknown
  innerText?: string
  ariaLabel?: string
  placeholder?: string
  /** For the assertion menu; '' for a password field */
  elementValue?: string
  inputType?: string
  /** Whether it is a password field */
  secret?: boolean
  pageTitle?: string
  pageUrl?: string
}

/**
 * What the app gets when picking ends: the element, or a cancel (Esc, recorder closed, or
 * `navigated`: the page changed while picking, `asserted`: the pick opened the check menu)
 */
export type PickResult =
  // plain: for a check that expects another text than the one `element` is found by
  // secret: whether it is a password field, when the page or the phone said
  | { element: ElementTarget; plain?: ElementTarget; secret?: boolean }
  | { cancelled: true; reason?: 'navigated' | 'asserted' }

/** After picking ends, clicks are neither passed to the page nor recorded for this long (a double-click) */
export const PICK_GRACE_MS = 500
