// Everything a project's settings file could say about its tests on an iPhone. It is read
// generously: a setting counts wherever it stands, because one that is missed can cost someone
// their app's data, and one too many only stops a run with a message.

import yaml from 'js-yaml'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Ruby also takes `:noReset` and `:"noReset"`, and Appium `appium:noReset`: all the same setting */
export const settingName = (key: string): string =>
  key
    .replace(/^:/, '')
    .replace(/^(['"])(.*)\1$/, '$2')
    .replace(/^appium:/, '')

// Never sent to an iPhone on this computer
const ELSEWHERE = ['android', 'browserstack']

function settingsOf(block: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(block)
    .map(([key, value]): [string, unknown] => [settingName(key), value])
    .filter(([name, value]) => !(ELSEWHERE.includes(name) && isRecord(value)))
    .flatMap(([name, value]) => (isRecord(value) ? settingsOf(value) : [[name, value]]))
}

/** Null when Raider can't read the file. Ruby may still understand it. */
export function iphoneSettings(capsText: string): Array<[string, unknown]> | null {
  try {
    // `json`: of two lines with the same key the last one counts, as in Ruby
    const root = yaml.load(capsText, { json: true })
    return isRecord(root) ? settingsOf(root) : null
  } catch {
    return null
  }
}

// A simulator's id has five parts, and an Android device's another form
const REAL_ID = /^([0-9a-f]{8}-[0-9a-f]{16}|[0-9a-f]{40})$/i

/** The real iPhone an id belongs to; '' for any other device's, for `auto` and for none */
export function realIphoneId(value: unknown): string {
  const id = String(value ?? '').trim()
  return REAL_ID.test(id) ? id.toLowerCase() : ''
}
