import type { ShownText } from '../foundText'
import type { AssertKind, ElementTarget, Step } from './step'

/**
 * Sent by the assertion context menu: a ready Step, or an assertion that still
 * needs its expected text from the user (text, value, title and URL checks).
 */
export interface PendingAssertion {
  pendingAssertion: AssertKind
  element?: ElementTarget
  /** The element found without its text, when `element` reads it: for an expected text that differs */
  plainElement?: ElementTarget
  /** For a value check: the field is no password */
  plainField?: true
  /** Fills in the expected text; only `KnownSecrets` lets a found text through */
  text: ShownText
}

export type AssertionMessage = Step | PendingAssertion

export const isPendingAssertion = (m: AssertionMessage): m is PendingAssertion =>
  'pendingAssertion' in m
