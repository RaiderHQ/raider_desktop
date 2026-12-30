import { findsPassword, withoutColours } from '@shared/passwordCode'
import { envPasswords } from '../results/envPasswords'

// A colour whose end can be in the next piece
// eslint-disable-next-line no-control-regex
const HALF_COLOUR = /\u001b(?:\[[\d;?]{0,20})?$/
// RSpec prints "Failure/Error:", the code, the message, then the lines it came from. An F alone
// is a failed test in its row of dots, which is shown at once.
const FAILURE = '/Error:'
const END = /\n(?:\S|[ \t]*(?:# |[\d.]+\) ))/
const MAX_FAILURE = 256 * 1024

/** Hides the passwords in what one stream of a run prints; `held` is what waits for the rest */
function hideInOutput(
  given: string,
  { values, hideIn }: ReturnType<typeof envPasswords>,
  isLast: boolean
): { shown: string; held: string } {
  let [shown, text] = ['', given]
  for (let at = text.indexOf(FAILURE); at !== -1; at = text.indexOf(FAILURE)) {
    const failure = text.slice(at)
    const found = failure.search(END)
    if (found === -1 && !isLast && failure.length < MAX_FAILURE) {
      return { shown: shown + hideIn(text.slice(0, at)), held: text.slice(at) }
    }
    const end = found === -1 ? failure.length : found
    const message = failure.slice(0, end)
    shown += hideIn(text.slice(0, at)) + hideIn(message, findsPassword(message))
    text = failure.slice(end)
  }
  // Only an end that could be the start of a password, or of a failure, waits
  const starts = isLast ? [] : [FAILURE, ...values]
  let end = isLast
    ? text.length
    : Math.max(0, text.length - Math.max(...starts.map((s) => s.length)))
  while (end < text.length && !starts.some((start) => start.startsWith(text.slice(end)))) end++
  return { shown: shown + hideIn(text.slice(0, end)), held: text.slice(end) }
}

type Show = (stream: 'stdout' | 'stderr', text: string, worker?: number) => void

/** Shows what a run prints as it comes, without the passwords */
export function outputMask(show: Show): { push: Show; flush: () => void } {
  const env = envPasswords()
  const waiting = new Map<string, { args: Parameters<Show>; held: string }>()
  const push = (isLast: boolean, ...args: Parameters<Show>): void => {
    const [stream, text, worker] = args
    const key = `${stream} ${worker}`
    const all = withoutColours((waiting.get(key)?.held ?? '') + text)
    const half = (!isLast && HALF_COLOUR.exec(all)?.[0]) || ''
    const { shown, held } = hideInOutput(all.slice(0, all.length - half.length), env, isLast)
    waiting.set(key, { args: [stream, '', worker], held: held + half })
    show(stream, shown, worker)
  }
  return {
    push: (...args) => push(false, ...args),
    flush: () => waiting.forEach(({ args }) => push(true, ...args))
  }
}
