import { rowPhrase, THIS_ELEMENT } from './describeStep'
import { isAboutSecret, mayShowFound } from './fieldSecrecy'
import { mayBeShown, readFound, type FoundText, type ShownText } from './foundText'
import { isSecretStep, isValidSecretName } from './secretSteps'
import type { Step } from './types/step'

export interface FailureReason {
  key: string
  params: Record<string, string>
  actualValue?: string
}

const R = 'failedStep.reason.'
const STILL_FAILING = /^\((?:still failing after|waited) \d+(?:\.\d+)?s\)\s/
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"'
const INCLUDE_RE = new RegExp(`^expected (${QUOTED}) to include (${QUOTED})`)
// What ruby_raider's checks say of the last thing they saw
const LAST_SEEN = /, last seen(: not found| [a-z ]+) after \d+(?:\.\d+)?s$/
const SHOWN_RE = new RegExp(
  `(not )?to have (exact text|text|value|title|url) (${QUOTED}), last seen(?: (${QUOTED}|nil)|: not found) after `
)
const QUOTED_ONLY = new RegExp(`^${QUOTED}$`)
const MAX_PRINTED = 80
const NETWORK_RE = /ECONNREFUSED|Net::ReadTimeout|UnknownHost/

const reason = (name: string, params: Record<string, string> = {}): FailureReason => ({
  key: R + name,
  params
})

/** The wait helper's `last seen:` state, matched by prefix. */
const waitHelperReason = (message: string): string => {
  const state = /last seen:\s*(.+)$/.exec(message)?.[1] ?? ''
  if (state.startsWith('not found') || state.startsWith('drop target not found')) return 'notFound'
  if (state.includes('stale') || state.includes('still moving')) return 'stale'
  if (state.startsWith('present but not visible')) return 'hidden'
  if (state.startsWith('visible but disabled')) return 'disabled'
  if (state.startsWith('click intercepted')) return 'covered'
  return 'unusable'
}

/** The string behind a printed double-quoted value; undefined for any escape beyond \" and \\. */
const unquote = (printed: string): string | undefined => {
  if (!QUOTED_ONLY.test(printed)) return undefined
  const inner = printed.slice(1, -1)
  if (inner.replace(/\\[\\"]/g, '').includes('\\')) return undefined
  return inner.replace(/\\(["\\])/g, '$1')
}

const shorten = (printed: string): string =>
  printed.length > MAX_PRINTED ? `${printed.slice(0, MAX_PRINTED - 1)}…` : printed

const LAST_SEEN_REASONS: Record<string, string> = {
  ': not found': 'notFound',
  ' hidden': 'hidden',
  ' disabled': 'disabled',
  ' visible': 'stillVisible',
  ' unchecked': 'notChecked'
}

interface Failure {
  exceptionClass?: string
  message: FoundText
}

const messageOf = ({ message }: Failure): string => readFound(message).replace(STILL_FAILING, '')

interface Shown {
  /** The check wants another text than this one: what it saw is what it expected */
  negated: boolean
  isValue: boolean
  expected: string
  /** undefined when there was no element */
  actual: string | undefined
}

/** What a check of a text, value, title or address says it saw */
const shownIn = (message: string): Shown | null => {
  const [, not, what, expected, actual] = SHOWN_RE.exec(message) ?? []
  return expected ? { negated: !!not, isValue: what === 'value', expected, actual } : null
}

/** What a check of an element saw instead, when it wasn't another text */
const lastSeenReason = (message: string): string | null => {
  // The texts themselves could say anything
  const shown = shownIn(message)
  if (shown) return shown.actual === undefined && !shown.negated ? 'notFound' : null
  if (message.includes(', but the element is stale')) return 'stale'
  return LAST_SEEN_REASONS[LAST_SEEN.exec(message)?.[1] ?? ''] ?? null
}

/** Why an element couldn't be used, in the words of ruby_raider's NotActionable */
const notActionable = (message: string): string => {
  if (message.includes('` covers it at (')) return 'covered'
  if (message.endsWith('` to be visible')) return 'hidden'
  if (message.endsWith('` to be enabled')) return 'disabled'
  if (message.endsWith('` to be stable')) return 'stale'
  return 'unusable'
}

const missingSecret = (cls: string, message: string): FailureReason | null => {
  const name = cls === 'KeyError' ? /^key not found: "(\w+)"/.exec(message)?.[1] : undefined
  return name && isValidSecretName(name) ? reason('secretMissing', { name }) : null
}

/** `mayShow`: whether what was found may be said, given whether it is a field's value */
const expectation = (
  message: string,
  app: boolean,
  mayShow: (isValue: boolean) => boolean
): FailureReason | null => {
  const shown = shownIn(message)
  if (shown?.negated) return null
  if (shown && (shown.actual === 'nil' || shown.actual === '""')) {
    return reason('expectedNothing', { expected: shorten(shown.expected) })
  }
  const include = INCLUDE_RE.exec(message)
  const got = /expected: (.+)\n\s*got: (.+)/.exec(message)
  const printed = shown?.actual
    ? { expected: shown.expected, actual: shown.actual }
    : include
      ? { expected: include[2].trim(), actual: include[1].trim() }
      : got
        ? { expected: got[1].trim(), actual: got[2].trim() }
        : null
  // A matcher like be_truthy prints no quoted expected value; the check line says it better.
  if (!printed || !QUOTED_ONLY.test(printed.expected)) return null
  if (!mayShow(!!shown?.isValue))
    return reason('valueHidden', { expected: shorten(printed.expected) })
  const actualValue = unquote(printed.actual)
  const result = reason(app ? 'expectedApp' : 'expected', {
    expected: shorten(printed.expected),
    actual: shorten(printed.actual)
  })
  return actualValue === undefined ? result : { ...result, actualValue }
}

/**
 * The plain-language reason a recorded step failed, as an i18n key plus values. `steps` are those
 * of its test, which tell whether it is about a password.
 */
export function failureReason(
  failure: Failure,
  step: Step,
  element: string,
  steps: Step[] = [step]
): FailureReason {
  const cls = failure.exceptionClass ?? ''
  const message = messageOf(failure)
  const isThis = !element || element === THIS_ELEMENT
  const row = 'element' in step ? rowPhrase(step.element) : null
  const params = { element: row ?? (isThis ? THIS_ELEMENT : `"${element}"`) }

  // It starts the sentence
  const staleName = params.element.replace(/^[a-z]/, (first) => first.toUpperCase())

  if (
    cls.includes('NoSuchElementError') ||
    cls.includes('UnknownObjectException') ||
    (message.includes('Unable to locate') && !cls.includes('ExpectationNotMetError'))
  )
    return reason('notFound', params)

  if (cls.includes('WaitHelper::TimeoutError') || /^Waited \d+(?:\.\d+)?s for /.test(message)) {
    const why = waitHelperReason(message)
    return reason(why, why === 'stale' ? { element: staleName } : params)
  }

  if (cls.includes('NotActionable')) {
    const why = notActionable(message)
    return reason(why, why === 'stale' ? { element: staleName } : params)
  }

  if (cls.includes('TimeoutError') && ['click', 'type', 'pressKey', 'wait'].includes(step.kind))
    return reason('timedOut', params)

  if (
    cls.includes('ElementNotInteractable') ||
    cls.includes('ElementClickIntercepted') ||
    cls.includes('ObjectDisabledException')
  )
    return reason('notInteractable', params)

  if (cls.includes('StaleElementReference')) return reason('stale', { element: staleName })

  if (cls.includes('ExpectationNotMetError') && (step.kind === 'assert' || step.kind === 'wait')) {
    const why = lastSeenReason(message)
    if (why)
      return reason(
        why,
        why === 'stale' || why === 'stillVisible' ? { element: staleName } : params
      )
    const onPhone = 'element' in step && !!step.element?.os
    const mayShow = (isValue: boolean): boolean => mayShowFound(step, steps, isValue)
    return expectation(message, onPhone, mayShow) ?? reason('checkFailed', params)
  }

  const secret = missingSecret(cls, message)
  if (secret) return secret

  if (step.kind === 'navigate' && (NETWORK_RE.test(cls) || NETWORK_RE.test(message)))
    return reason('cantOpen', { url: step.url })

  return reason('generic')
}

/** Why a test on a phone failed before its first step: the app wasn't open yet. */
export function openingReason(failure: Failure): FailureReason {
  const { exceptionClass = '' } = failure
  const message = messageOf(failure)
  if (/Timeout/.test(exceptionClass) || /\btime(?:d )?out\b/i.test(message))
    return reason('openTimeout')
  if (exceptionClass.includes('ECONNREFUSED')) return reason('openUnreachable')
  if (/ECONNRESET|EOFError/.test(exceptionClass)) return reason('openNoAnswer')
  return reason('didNotOpen')
}

/** The plain reason a test written in code failed; null when its message doesn't tell. */
export function codeFailureReason(failure: Failure, mobile: boolean): FailureReason | null {
  const { exceptionClass = '' } = failure
  const message = messageOf(failure)
  if (/NoSuchElementError|UnknownObjectException/.test(exceptionClass))
    return reason('codeNotFound')
  if (exceptionClass.includes('ExpectationNotMetError')) {
    if (lastSeenReason(message) === 'notFound') return reason('codeNotFound')
    const shown = shownIn(message)
    // `expected: "a" got: "b"` doesn't say whether "b" was in a password field
    const why = shown && expectation(message, mobile, (isValue) => !isValue)
    // Nobody knows whether the field is one for a password, so this doesn't say so
    return why?.key === `${R}valueHidden` ? reason('codeValue', why.params) : why
  }
  if (mobile && exceptionClass.includes('SessionNotCreated')) {
    return openingReason(failure)
  }
  if (mobile && /^Net::(?:Read|Open)Timeout$/.test(exceptionClass)) return reason('phoneTimeout')
  return missingSecret(exceptionClass, message)
}

// These say what went wrong with the element, never what is typed or found in it
const SAFE_CLASS =
  /KeyError|NoSuchElement|UnknownObject|NotActionable|Timeout|NotInteractable|ClickIntercepted|ObjectDisabled|StaleElement/

/** What is known of the step that failed */
export interface FailedAt {
  /** Null when that isn't known: the steps may have changed since, so no note about a field counts */
  step: Step | null
  /** The steps of its test; empty when Raider doesn't know them */
  steps: Step[]
  /** For what has no steps, as a trace: the test types a password, or failed on that very field */
  typesPassword?: boolean
  onPassword?: boolean
}

/** Whether the raw message may hold what is in a password field */
function mayHoldSecret(failure: Failure, { step, steps, ...test }: FailedAt): boolean {
  if (test.onPassword) return true
  const { exceptionClass = '' } = failure
  const message = messageOf(failure)
  if (SAFE_CLASS.test(exceptionClass) || lastSeenReason(message)) return false
  const shown = shownIn(message)
  if (shown?.actual === 'nil' || shown?.actual === '""') return false
  if (step) {
    const isCheck = step.kind === 'assert' || step.kind === 'wait'
    return isSecretStep(step) || (isCheck && !mayShowFound(step, steps, !!shown?.isValue))
  }
  if (shown) return shown.isValue
  // `expected: "a" got: "b"` doesn't say what it is about; words of the test's own have no value
  return (
    exceptionClass.includes('ExpectationNotMetError') &&
    /["'`]|\b(?:expected|got)\b/i.test(message) &&
    (!!test.typesPassword || steps.some((each) => isAboutSecret(each, steps)))
  )
}

/** The raw message of a failure, wherever it is shown; null when it could hold a password */
export const shownMessage = (failure: Failure, at: FailedAt): ShownText | null =>
  mayHoldSecret(failure, at) ? null : mayBeShown(readFound(failure.message))

const SEEN_VALUE = new RegExp(`(to have value ${QUOTED}, last seen )${QUOTED}`, 'g')
const GOT = /^([ \t]*got: ).+$/gm
const INCLUDED = new RegExp(`(expected )${QUOTED}(?= to include )`, 'g')

/**
 * What a run printed, with `hidden` for each value that could be a password. `steps` are those of
 * its tests, as far as Raider knows them.
 */
export function shownLog(log: FoundText, steps: Step[], hidden: string): ShownText {
  const inPlace = (_match: string, before: string): string => before + hidden
  const text = readFound(log).replace(SEEN_VALUE, inPlace)
  // Such a line doesn't say what it is about
  const typesPassword = steps.some((step) => isAboutSecret(step, steps))
  return mayBeShown(typesPassword ? text.replace(GOT, inPlace).replace(INCLUDED, inPlace) : text)
}
