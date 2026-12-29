import { readdirSync, readFileSync } from 'fs'
import { join, relative, sep } from 'path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', 'src')

const sources = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

describe('text that was found', () => {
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
