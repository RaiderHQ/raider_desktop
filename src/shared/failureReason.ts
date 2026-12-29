import { rowPhrase, THIS_ELEMENT } from './describeStep'
import { isValidSecretName } from './secretSteps'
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
  `to have (?:exact text|text|value|title|url) (${QUOTED}), last seen(?: (${QUOTED}|nil)|: not found) after `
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

/** What a check of an element saw instead, when it wasn't another text */
const lastSeenReason = (message: string): string | null => {
  // The texts themselves could say anything
  const shown = SHOWN_RE.exec(message)
  if (shown) return shown[2] === undefined ? 'notFound' : null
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

const expectation = (message: string, app: boolean): FailureReason | null => {
  const shown = SHOWN_RE.exec(message)
  if (shown && (shown[2] === 'nil' || shown[2] === '""')) {
    return reason('expectedNothing', { expected: shorten(shown[1]) })
  }
  const include = INCLUDE_RE.exec(message)
  const got = /expected: (.+)\n\s*got: (.+)/.exec(message)
  const printed = shown?.[2]
    ? { expected: shown[1], actual: shown[2] }
    : include
      ? { expected: include[2].trim(), actual: include[1].trim() }
      : got
        ? { expected: got[1].trim(), actual: got[2].trim() }
        : null
  // A matcher like be_truthy prints no quoted expected value; the check line says it better.
  if (!printed || !QUOTED_ONLY.test(printed.expected)) return null
  const actualValue = unquote(printed.actual)
  const result = reason(app ? 'expectedApp' : 'expected', {
    expected: shorten(printed.expected),
    actual: shorten(printed.actual)
  })
  return actualValue === undefined ? result : { ...result, actualValue }
}

/** The plain-language reason a recorded step failed, as an i18n key plus values. */
export function failureReason(
  failure: { exceptionClass?: string; message: string },
  step: Step,
  element: string
): FailureReason {
  const cls = failure.exceptionClass ?? ''
  const message = failure.message.replace(STILL_FAILING, '')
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
    return expectation(message, onPhone) ?? reason('checkFailed', params)
  }

  const secret = missingSecret(cls, message)
  if (secret) return secret

  if (step.kind === 'navigate' && (NETWORK_RE.test(cls) || NETWORK_RE.test(message)))
    return reason('cantOpen', { url: step.url })

  return reason('generic')
}

interface Failure {
  exceptionClass?: string
  message: string
}

/** Why a test on a phone failed before its first step: the app wasn't open yet. */
export function openingReason({ exceptionClass = '', message }: Failure): FailureReason {
  if (/Timeout/.test(exceptionClass) || /\btime(?:d )?out\b/i.test(message))
    return reason('openTimeout')
  if (exceptionClass.includes('ECONNREFUSED')) return reason('openUnreachable')
  if (/ECONNRESET|EOFError/.test(exceptionClass)) return reason('openNoAnswer')
  return reason('didNotOpen')
}

/** The plain reason a test written in code failed; null when its message doesn't tell. */
export function codeFailureReason(
  { exceptionClass = '', message: full }: Failure,
  mobile: boolean
): FailureReason | null {
  const message = full.replace(STILL_FAILING, '')
  if (/NoSuchElementError|UnknownObjectException/.test(exceptionClass))
    return reason('codeNotFound')
  if (exceptionClass.includes('ExpectationNotMetError')) {
    if (lastSeenReason(message) === 'notFound') return reason('codeNotFound')
    return expectation(message, mobile)
  }
  if (mobile && exceptionClass.includes('SessionNotCreated')) {
    return openingReason({ exceptionClass, message })
  }
  if (mobile && /^Net::(?:Read|Open)Timeout$/.test(exceptionClass)) return reason('phoneTimeout')
  return missingSecret(exceptionClass, message)
}
