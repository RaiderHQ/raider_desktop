import { englishText } from '@shared/describeStepEnglish'
import { nameTells, withoutFound } from '@shared/passwordCode'

const PATH = /^(?:~?[\\/]|\.{1,2}[\\/]|[a-z]:[\\/])/i
// A shorter one, or a plain word, is also part of ordinary text
const isTelling = (value: string): boolean => value.length >= 8 && !/^[a-z]+$/i.test(value)

function isOne(name: string, value: string): boolean {
  if (/^RAIDER_SECRET(?:_|$)/.test(name)) return value !== ''
  if (/^(?:OLD)?PWD$/.test(name) || PATH.test(value)) return false
  return nameTells(name) === 'password' && isTelling(value)
}

/**
 * The passwords in the environment that the tests get, and what takes them out of a text: also
 * the value that a check found, when that `isPassword`
 */
export function envPasswords(): {
  values: string[]
  hideIn: (text: string, isPassword?: boolean) => string
} {
  const values = Object.entries(process.env)
    .map(([name, value]) => [name, value?.trim() ?? ''])
    .filter(([name, value]) => isOne(name, value))
    // As Ruby prints it in quotes, too
    .flatMap(([, value]) => [value, value.replace(/["\\]/g, '\\$&')])
    // The longest first, as one can start with another
    .sort((a, b) => b.length - a.length)
  const patterns = values.map((value) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // Another only as all of a line, or of what is in quotes
    return isTelling(value) ? escaped : `(?<=^[ \\t]*|(?<!=)")${escaped}(?=[ \\t]*\\r?$|")`
  })
  const pattern = new RegExp(patterns.join('|') || '(?!)', 'gm')
  const hidden = englishText('run.hiddenValue')
  const hideIn = (text: string, isPassword = false): string =>
    (isPassword ? withoutFound(text, hidden) : text).replace(pattern, () => hidden)
  return { values, hideIn }
}
