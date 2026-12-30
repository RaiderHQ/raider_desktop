// What the code of a failed check tells: whether the value it found could be a password. A test
// written by hand has no steps, so its code is all there is to go by.

const MAX_LINE = 1000
const PASSWORD = /pass(?:word|wd|code|phrase)|^(?:passwd|pwd|secret)$/
// Other things too, as map.pin: only with a word for a field
const SHORT = /^(?:pass|pin)$/
const FIELD = /^(?:field|input|box|textbox)$/
// They say nothing of what is in the field
const NEUTRAL =
  /^(?:field|input|box|textbox|text|element|elem|el|item|control|value|find|get|by|id|css|xpath|name|accessibility|type|confirmation|confirm|repeat|again|new|old|.{0,2})$/
// Before the word for a password. After it, all but the above is, as password_policy
const ABOUT = /^(?:forgot|forgotten|reset|show|hide|toggle|change|no|invalid|wrong|missing|label)$/

// The name of a field on a phone's screen also has these, which say nothing of what is in it
const OF_FIELD =
  /^(?:edit|edittext|entry|textfield|textinput|required|optional|mandatory|here|please)$/
const NOT_ITSELF = /^(?:search|find|filter|name|type)$/

const READS_VALUE =
  /(?:\.(?:(?:dom_)?attribute|property)\(\s*(?:["']value["']|:value)\s*\)|\[\s*(?:["']value["']|:value)\s*\]|\.value)$/
const CONVERTED = /(?:\.(?:text|to_s|strip|chomp|downcase|upcase))+$/
const LAST_NAME = /@?\w+[?!]?(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?$/
const ASSIGNED =
  /(?:^|[{;])\s*(?:(?:let!?|(subject))(?:\(:(\w+)\))?\s*\{\s*(.+?)\s*\}|(@?\w+)\s*(?:\|\|)?=(?![=~>])\s*(.+?))\s*$/
const CHECK = /\b(?:expect\s*\(([^]*?)\)\s*|is_expected)\.(?:to|not_to|to_not)\b([^\n]*)/
const MAX_LOOKED_UP = 3

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .filter(Boolean)

/** What a name such as password_field, or find(id: 'user-pin'), is the name of */
export function nameTells(name: string): 'password' | 'nothing' | 'other' {
  const words = wordsOf(name)
  const hasField = words.some((word) => FIELD.test(word)) || /["']/.test(name)
  const at = words.findIndex((w) => PASSWORD.test(w) || (hasField && SHORT.test(w)))
  if (at === -1) return words.every((w) => NEUTRAL.test(w) || SHORT.test(w)) ? 'nothing' : 'other'
  const after = words.slice(at + 1)
  const isIt = after.every((w) => NEUTRAL.test(w) || PASSWORD.test(w))
  return isIt && !words.slice(0, at).some((w) => ABOUT.test(w)) ? 'password' : 'other'
}

/**
 * Whether this is what a field for a password is called. Not a hint for one: that is no password.
 * An id can have its app or screen before it, and a label can say more after it, as in
 * "Password (at least 8 characters)".
 */
export function isPasswordFieldName(name: string, from: 'id' | 'words'): boolean {
  const own = name.replace(/^[\w.]+:id\//, '')
  const parts = own.split(from === 'id' ? /[.:/]/ : /[*,:;(\n]/).filter((part) => part.trim())
  const part = parts.at(from === 'id' ? -1 : 0) ?? ''
  return [own, part].some((each) => {
    const words = wordsOf(each).filter((word) => !OF_FIELD.test(word))
    // Known to be a field, so that "PIN" is enough
    return (
      !words.some((word) => NOT_ITSELF.test(word)) &&
      nameTells([...words, 'field'].join(' ')) === 'password'
    )
  })
}

/** `above`: the lines before it, for a variable that is set there */
function holdsPassword(code: string, above: string[], readsValue = false, lookedUp = 0): boolean {
  const converted = code.trim().replace(CONVERTED, '')
  const target = converted.replace(READS_VALUE, '')
  const reads = readsValue || target !== converted
  const name = LAST_NAME.exec(target)?.[0] ?? ''
  const tells = nameTells(name)
  if (tells === 'password') return true
  if (name === target && !(reads && tells === 'other') && lookedUp < MAX_LOOKED_UP) {
    for (let i = above.length - 1; i >= 0; i--) {
      const [, subject, helper, block, variable, value] =
        (above[i].length <= MAX_LINE && ASSIGNED.exec(above[i])) || []
      if (name && [subject, helper, variable].includes(name))
        return holdsPassword(block ?? value, above.slice(0, i), reads, lookedUp + 1)
    }
  }
  return reads && !!name && tells === 'nothing'
}

/** Whether the value that a check finds is a password, or in a field nothing is known of */
export function findsPassword(code: string, above: string[] = []): boolean {
  const [found, given, matcher] = CHECK.exec(code.slice(0, 2 * MAX_LINE)) ?? []
  if (!found) return false
  return holdsPassword(given || 'subject', above, /\bhave_attributes\W+value\b/.test(matcher))
}

/** Text without the colours of a terminal, which can stand anywhere: also within a password */
export const withoutColours = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '')

const QUOTED = /"(?!(?:true|false)")(?:[^"\\]|\\.)+"/g
const FOUND = /^(\s*got: |.*, last seen |.* but had attributes )(.*)/
const EXPECTED = /^(\s*(?:\([^)]*\) )?expected `?)("(?:[^"\\]|\\.)+")/

/** A failure's message without the text that its check found: not a number, true or nil */
export function withoutFound(message: string, hidden: string): string {
  let inDiff = false
  return message
    .split('\n')
    .map((line) => {
      if (/^\s*Diff:/.test(line)) inDiff = true
      if (inDiff && /^\s*\+/.test(line)) return line.replace(/\+.*/, () => `+${hidden}`)
      const hide = (_all: string, before: string, found: string): string =>
        before + found.replace(QUOTED, () => `"${hidden}"`)
      return FOUND.test(line) ? line.replace(FOUND, hide) : line.replace(EXPECTED, hide)
    })
    .join('\n')
}
