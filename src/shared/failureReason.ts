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
  if (mobile && /SessionNotCreated|ECONNREFUSED/.test(exceptionClass)) {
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

// Up to the last time on its line, as what was found could say anything
const VALUE_CHECK = /to have (?:value|attribute (?:"value"|:value))(?=[ ,])|, last seen |\n/g
const SEEN_FOR = / after \d+(?:\.\d+)?s/g

/**
 * Where checks of a field's value say what it held, whatever they expected: a text, a pattern, or
 * any value at all.
 */
function seenValues(text: string): [start: number, end: number][] {
  const found: [number, number][] = []
  // What a line says it saw reaches to its end, so there is one at most
  let at: 'start' | 'check' | 'done' = 'start'
  for (const { index, 0: part } of text.matchAll(VALUE_CHECK)) {
    if (part === '\n') at = 'start'
    else if (part !== ', last seen ') at = at === 'done' ? at : 'check'
    else if (at === 'check') {
      at = 'done'
      const start = index + part.length
      const newline = text.indexOf('\n', start)
      const line = text.slice(start, newline === -1 ? undefined : newline)
      const last = [...line.matchAll(SEEN_FOR)].pop()
      const value = line.slice(0, last?.index)
      if (value !== 'nil' && value !== '""') found.push([start, start + value.length])
    }
  }
  return found
}

/** Whether the raw message may hold what is in a password field */
function mayHoldSecret(failure: Failure, { step, steps, ...test }: FailedAt): boolean {
  if (test.onPassword) return true
  const { exceptionClass = '' } = failure
  const message = messageOf(failure)
  if (SAFE_CLASS.test(exceptionClass) || lastSeenReason(message)) return false
  const shown = shownIn(message)
  if (shown?.actual === 'nil' || shown?.actual === '""') return false
  // What a step of the test's own code does isn't known either
  if (step && step.kind !== 'custom') {
    const isCheck = step.kind === 'assert' || step.kind === 'wait'
    return isSecretStep(step) || (isCheck && !mayShowFound(step, steps, !!shown?.isValue))
  }
  if (seenValues(message).length > 0) return true
  if (shown) return false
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

const MAX_LINE = 200

/** The same on one line, for where there is no room for more */
export function shownLine(failure: Failure, at: FailedAt): ShownText | null {
  const line = shownMessage(failure, at)?.replace(/\s+/g, ' ').trim()
  if (line === undefined) return null
  return mayBeShown(line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line)
}

// The colours of a terminal
// eslint-disable-next-line no-control-regex
const COLOUR = /\u001b\[[\d;?]*[A-Za-z]/g
const GOT = /^([ \t]*got: ).+$/gm
const INCLUDED = new RegExp(`(expected )${QUOTED}(?= to include )`, 'g')

/** A piece of what a run printed */
export interface Printed {
  stream: 'stdout' | 'stderr'
  chunk: FoundText
  worker?: number
}

type Range = [start: number, end: number]

/** Where the text has a value that could be a password, from first to last */
function secretRanges(text: string, typesPassword: boolean): Range[] {
  const ranges = seenValues(text)
  // Such a line doesn't say what it is about
  for (const pattern of typesPassword ? [GOT, INCLUDED] : []) {
    for (const { index, 0: match, 1: before } of text.matchAll(pattern))
      ranges.push([index + before.length, index + match.length])
  }
  return ranges.sort(([a], [b]) => a - b)
}

/** The pieces without their colours, and the text they are together */
function plainPieces(pieces: string[]): { text: string; ends: number[] } {
  const all = pieces.join('')
  const colours = [...all.matchAll(COLOUR)]
  let [end, removed, next] = [0, 0, 0]
  const ends = pieces.map((piece) => {
    end += piece.length
    for (; next < colours.length; next++) {
      const { index, 0: code } = colours[next]
      if (index + code.length > end) break
      removed += code.length
    }
    // A colour can be in two pieces
    const begun = next < colours.length ? Math.max(0, end - colours[next].index) : 0
    return end - removed - begun
  })
  return { text: all.replace(COLOUR, ''), ends }
}

/** Each piece with `hidden` in place of what is in the ranges; one across pieces is in its first */
function withoutRanges(text: string, ends: number[], ranges: Range[], hidden: string): string[] {
  let [at, next] = [0, 0]
  return ends.map((end) => {
    let out = ''
    for (; next < ranges.length && ranges[next][0] < end; next++) {
      const [start, rangeEnd] = ranges[next]
      // One within another is hidden already
      if (rangeEnd <= at) continue
      out += text.slice(at, start) + (start >= at ? hidden : '')
      at = rangeEnd
    }
    if (at < end) {
      out += text.slice(at, end)
      at = end
    }
    return out
  })
}

/**
 * The pieces that a run printed, with `hidden` for each value that could be a password. `steps`
 * are those of its tests, as far as Raider knows them.
 */
export function shownOutput(output: Printed[], steps: Step[], hidden: string): ShownText[] {
  const typesPassword = steps.some((step) => isAboutSecret(step, steps))
  // A line can be in several pieces, with what other workers print in between
  const writers = new Map<string, number[]>()
  output.forEach(({ stream, worker }, i) => {
    const writer = `${stream} ${worker}`
    const own = writers.get(writer)
    if (own) own.push(i)
    else writers.set(writer, [i])
  })
  const shown: ShownText[] = []
  for (const own of writers.values()) {
    const { text, ends } = plainPieces(own.map((i) => readFound(output[i].chunk)))
    const pieces = withoutRanges(text, ends, secretRanges(text, typesPassword), hidden)
    own.forEach((i, n) => (shown[i] = mayBeShown(pieces[n])))
  }
  return shown
}

/** The same for all of it in one */
export const shownLog = (log: FoundText, steps: Step[], hidden: string): ShownText =>
  shownOutput([{ stream: 'stdout', chunk: log }], steps, hidden)[0]
