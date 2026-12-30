// Reads and edits a mobile project's config/capabilities.yml and the platform line of its
// config/config.yml, line by line. Neither file is ever written back from a YAML parser:
// that would reorder keys and drop comments.

import { isDeepStrictEqual } from 'util'
import yaml from 'js-yaml'
import type {
  DeviceBlock,
  DeviceEdit,
  DeviceFields,
  MobileOs,
  MobilePlatform
} from '@shared/types/mobile'

const FIELDS: Array<keyof DeviceFields> = ['deviceName', 'platformVersion', 'app']

// Line breaks (YAML 1.1 has five) and control characters can't stand in a quoted scalar, and
// Ruby can't load a file with U+FFFE or U+FFFF in it
// eslint-disable-next-line no-control-regex
const UNWRITABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/

/** Why an edit was refused; nothing was written */
export class DeviceFileError extends Error {}

const indentOf = (line: string): number => line.length - line.trimStart().length
const isBlank = (line: string): boolean => line.trim() === '' || line.trimStart().startsWith('#')

const keyPattern = (key: string): string => `(?:${key}|'${key}'|"${key}")`
const COMMENT_ONLY = '\\s*(?:#.*)?$'
const OPTIONS = `${keyPattern('appium:options')}\\s*:${COMMENT_ONLY}`

/** The line `<key>: <value>`, split so that the value alone can be replaced */
interface Scalar {
  /** Up to and including the colon */
  head: string
  value: string
  /** What follows the value: a comment with the space before it, and a CRLF file's \r */
  tail: string
}

/** Null when the line isn't this key's; throws for a value that isn't on this line alone */
function splitScalar(line: string, key: string): Scalar | null {
  const match = line.match(new RegExp(`^(\\s*${keyPattern(key)}\\s*:)(?=\\s|$)([^]*)$`))
  if (!match) return null
  const [, head, rest] = match
  const text = rest.trimStart()
  if (text === '' || text.startsWith('#')) return { head, value: '', tail: rest }
  const quoted = text.match(/^(?:'((?:[^']|'')*)'|"((?:[^"\\]|\\.)*)")(\s*|\s+#[^]*)$/)
  if (quoted) {
    const value =
      quoted[1] !== undefined
        ? quoted[1].replace(/''/g, "'")
        : quoted[2].replace(/\\(["\\/])/g, '$1')
    return { head, value, tail: quoted[3] }
  }
  // Blocks, lists, maps, anchors, aliases, tags and unfinished quotes
  if (/^['"|>&*!{[]/.test(text)) throw new DeviceFileError('value')
  const tail = text.match(/(?:\s+#[^]*|\s*)$/)?.[0] ?? ''
  return { head, value: text.slice(0, text.length - tail.length), tail }
}

function readScalar(line: string, key: string): string | null {
  try {
    return splitScalar(line, key)?.value ?? null
  } catch {
    return ''
  }
}

/** Line index of `appium:options:` for the block, or -1 */
function findOptionsLine(all: string[], block: DeviceBlock): number {
  if (block === 'top') return all.findIndex((line) => new RegExp(`^${OPTIONS}`).test(line))
  const opens = new RegExp(`^${keyPattern(block)}\\s*:${COMMENT_ONLY}`)
  const start = all.findIndex((line) => opens.test(line))
  if (start === -1) return -1
  for (let i = start + 1; i < all.length; i++) {
    if (isBlank(all[i])) continue
    if (indentOf(all[i]) === 0) return -1
    if (new RegExp(`^\\s+${OPTIONS}`).test(all[i])) return i
  }
  return -1
}

/** Line indexes of the block's own keys; a deeper map's keys are not among them */
function childLines(all: string[], at: number): { own: number[]; last: number } {
  const own: number[] = []
  let last = -1
  let indent = -1
  for (let i = at + 1; i < all.length; i++) {
    if (isBlank(all[i])) continue
    if (indentOf(all[i]) <= indentOf(all[at])) break
    if (indent === -1) indent = indentOf(all[i])
    if (indentOf(all[i]) === indent) own.push(i)
    last = i
  }
  return { own, last }
}

export function detectMobilePlatform(capsText: string): MobilePlatform | null {
  const all = capsText.split('\n')
  if (findOptionsLine(all, 'ios') !== -1 && findOptionsLine(all, 'android') !== -1) {
    return 'cross_platform'
  }
  if (findOptionsLine(all, 'top') === -1) return null
  for (const line of all) {
    const name = readScalar(line, 'platformName')?.toLowerCase()
    if (indentOf(line) === 0 && (name === 'ios' || name === 'android')) return name
  }
  return null
}

export function readDeviceFields(capsText: string, block: DeviceBlock): DeviceFields | null {
  const all = capsText.split('\n')
  const at = findOptionsLine(all, block)
  if (at === -1) return null
  const fields: DeviceFields = { deviceName: '', platformVersion: '', app: '' }
  const { own } = childLines(all, at)
  for (const key of FIELDS) {
    for (const i of own) {
      // Of two lines with the same key, Ruby uses the last
      fields[key] = readScalar(all[i], key) ?? fields[key]
    }
  }
  return fields
}

/** The platform a cross-platform project runs on, or null when it names none of the two */
export function readRunOn(configText: string | null): MobileOs | null {
  let runOn: MobileOs | null = null
  for (const line of configText?.split('\n') ?? []) {
    const value = readScalar(line, 'platform')
    if (value === null || indentOf(line) !== 0) continue
    // The generated file says `:ios`
    const name = value.replace(/^:/, '')
    runOn = name === 'ios' || name === 'android' ? name : null
  }
  return runOn
}

/** A value that goes on over the next lines can't be replaced on its own line */
function assertOneLine(all: string[], at: number): void {
  const next = all.slice(at + 1).find((line) => !isBlank(line))
  if (next !== undefined && indentOf(next) > indentOf(all[at])) throw new DeviceFileError('value')
}

/**
 * A last look before a file is written: what a YAML parser reads must differ from before in the
 * edited keys only. A file the parser can't read (or one with anchors, where one edit can reach
 * several places) has only the line rules to go by.
 */
function assertOnlyChanged(before: string, after: string, apply: (root: YamlMap) => void): void {
  if (/(?:^|\s)&\S/.test(before)) return
  let expected: unknown
  try {
    expected = yaml.load(before) ?? {}
  } catch {
    return
  }
  try {
    apply(expected as YamlMap)
    if (isDeepStrictEqual(yaml.load(after), expected)) return
  } catch {
    // Not valid any more, or not shaped as its lines looked
  }
  throw new DeviceFileError('changed')
}

type YamlMap = { [key: string]: YamlMap | string | boolean }

/**
 * Sets the given keys in a block's appium:options, as `key: 'value'`. Every other line stays
 * byte-identical, line endings included, and a comment behind the value stays too. A missing
 * key is added as the block's last line. Throws DeviceFileError when the edit isn't safe.
 */
export function writeDeviceFields(capsText: string, block: DeviceBlock, edit: DeviceEdit): string {
  const entries = FIELDS.flatMap((key) => {
    const value = edit[key]
    return value === undefined ? [] : [[key, value] as const]
  })
  if (entries.some(([, value]) => UNWRITABLE.test(value))) throw new DeviceFileError('character')
  // Split on \n only, so a CRLF file's lines keep their \r
  const all = capsText.split('\n')
  const at = findOptionsLine(all, block)
  if (at === -1) throw new DeviceFileError('block')
  for (const [key, value] of entries) {
    const quoted = `'${value.replace(/'/g, "''")}'`
    const { own, last } = childLines(all, at)
    const matches = own.filter((i) => readScalar(all[i], key) !== null)
    if (matches.length > 1) throw new DeviceFileError('duplicate')
    const [target] = matches
    if (target !== undefined) {
      const line = splitScalar(all[target], key) as Scalar
      assertOneLine(all, target)
      all[target] = `${line.head} ${quoted}${line.tail}`
      continue
    }
    const indent = own.length > 0 ? indentOf(all[own[0]]) : indentOf(all[at]) + 2
    const after = last === -1 ? at : last
    const added = `${' '.repeat(indent)}${key}: ${quoted}`
    if (after === all.length - 1) {
      // The file ends without a line break: the new last line ends the same way
      const crlf = capsText.includes('\r\n')
      if (crlf) all[after] += '\r'
      all.push(added)
    } else {
      all.splice(after + 1, 0, all[after].endsWith('\r') ? `${added}\r` : added)
    }
  }
  const text = all.join('\n')
  assertOnlyChanged(capsText, text, (root) => {
    const parent = block === 'top' ? root : (root[block] as YamlMap)
    const options = (parent['appium:options'] ??= {}) as YamlMap
    for (const [key, value] of entries) options[key] = value
  })
  return text
}

/** Turns off the iPhone setting that closes the app's own messages; the rest stays as it is */
export function writeKeepMessages(capsText: string, block: 'top' | 'ios'): string {
  const all = capsText.split('\n')
  const at = findOptionsLine(all, block)
  if (at === -1) throw new DeviceFileError('block')
  const key = 'autoDismissAlerts'
  const matches = childLines(all, at).own.filter((i) => readScalar(all[i], key) !== null)
  if (matches.length !== 1) throw new DeviceFileError('duplicate')
  const [target] = matches
  const line = splitScalar(all[target], key) as Scalar
  assertOneLine(all, target)
  all[target] = `${line.head} false${line.tail}`
  const text = all.join('\n')
  assertOnlyChanged(capsText, text, (root) => {
    const parent = block === 'top' ? root : (root[block] as YamlMap)
    ;(parent['appium:options'] as YamlMap)[key] = false
  })
  return text
}

/** Sets `platform:` in config.yml, adding the line first when it is missing; null means no file */
export function writeRunOn(configText: string | null, runOn: MobileOs): string {
  if (configText === null) return `platform: ${runOn}\n`
  const all = configText.split('\n')
  const matches = all.flatMap((line, i) =>
    indentOf(line) === 0 && readScalar(line, 'platform') !== null ? [i] : []
  )
  if (matches.length > 1) throw new DeviceFileError('duplicate')
  const [target] = matches
  if (target !== undefined) {
    const line = splitScalar(all[target], 'platform') as Scalar
    assertOneLine(all, target)
    all[target] = `${line.head} ${runOn}${line.tail}`
  } else {
    // Not above a `---`: that would make it a document of its own
    const start = all.findIndex((line) => !isBlank(line))
    const at = start !== -1 && /^---\s*$/.test(all[start]) ? start + 1 : 0
    all.splice(at, 0, `platform: ${runOn}${configText.includes('\r\n') ? '\r' : ''}`)
  }
  const text = all.join('\n')
  assertOnlyChanged(configText, text, (root) => {
    root.platform = runOn
  })
  return text
}
