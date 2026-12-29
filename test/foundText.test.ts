import { readdirSync, readFileSync } from 'fs'
import { join, relative, sep } from 'path'
import { format, inspect } from 'util'
import { createInstance } from 'i18next'
import { describe, expect, it } from 'vitest'
import { foundText, readFound } from '../src/shared/foundText'

const resources = { en: { translation: { key: 'It was {{found}}' } } }
const SRC = join(__dirname, '..', 'src')

const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

describe('text that was found', () => {
  const found = foundText('hunter2')

  it.each([
    ['a template', (): string => `${found}`],
    ['String()', (): string => String(found)],
    ['adding', (): string => 'a ' + found],
    ['join', (): string => [found, found].join(', ')],
    ['JSON', (): string => JSON.stringify({ found })],
    ['console.log', (): string => format('%s %o %O', found, found, found) + format({ found })],
    ['inspect', (): string => inspect({ found }, { showHidden: true, depth: null })],
    ['a translation', (): string => createInstance({ lng: 'en', resources }).t('key', { found })],
    ['its entries', (): string => JSON.stringify([{ ...found }, Object.entries(found)])],
    [
      'a file or an attribute',
      (): string => new TextDecoder().decode(new TextEncoder().encode(found as never))
    ]
  ])('is not shown by %s', (_what, write) => expect(write()).not.toContain('hunter2'))

  it('does not arrive in another process', () => {
    // What Electron sends objects with
    expect(inspect(structuredClone({ found }), { showHidden: true })).not.toContain('hunter2')
  })

  it('is an error, not empty, when what arrived was not wrapped again', () =>
    expect(() => readFound(structuredClone(found))).toThrow('not wrapped'))

  it('is marked as hidden in a log', () => expect(inspect({ found })).toBe('{ found: (hidden) }'))

  it('has a length, and is what it was to the checks', () => {
    expect(found).toHaveLength(7)
    expect(readFound(found)).toBe('hunter2')
  })

  // Another file that needs it shown goes through these checks, or it could show a password
  it('is only read by the checks for passwords', () => {
    const readers = sources(SRC)
      .filter((path) => /\b(?:readFound|mayBeShown)\b/.test(readFileSync(path, 'utf-8')))
      .map((path) => relative(SRC, path).split(sep).join('/'))
    expect(readers.sort()).toEqual([
      'shared/failureReason.ts',
      'shared/fieldSecrecy.ts',
      'shared/foundText.ts'
    ])
  })
})
