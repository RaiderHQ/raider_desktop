// @vitest-environment node
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

describe('the window icon', () => {
  const source = readFileSync('src/main/index.ts', 'utf-8')
  const icons = [...source.matchAll(/'\.\.\/\.\.\/(resources\/[^']+)'/g)].map(([, icon]) => icon)

  it('is named for macOS, Windows and Linux', () => expect(icons).toHaveLength(3))

  it.each(icons)('%s is there', (icon) => expect(existsSync(join(process.cwd(), icon))).toBe(true))
})
