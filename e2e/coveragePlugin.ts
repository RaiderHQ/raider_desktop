import fs from 'fs'
import path from 'path'
import { createInstrumenter } from 'istanbul-lib-instrument'
import type { Plugin } from 'vite'

/**
 * Counts the lines that run, for the end-to-end tests. Only with E2E_COVERAGE set to a folder.
 * Every file it sees gets a report with zeros there, so files that never run count too.
 */
export function countLines(): Plugin[] {
  const folder = process.env.E2E_COVERAGE
  if (!folder) return []
  fs.mkdirSync(folder, { recursive: true })
  const src = path.resolve(__dirname, '../src') + path.sep
  return [
    {
      name: 'count-lines',
      // Before TypeScript is taken out, so the line numbers are those of the file
      enforce: 'pre',
      transform(code, id): { code: string; map: null } | undefined {
        if (!id.startsWith(src) || !/\.tsx?$/.test(id)) return undefined
        const instrumenter = createInstrumenter({
          esModules: true,
          compact: false,
          coverageGlobalScope: 'globalThis',
          coverageGlobalScopeFunc: false,
          parserPlugins: ['typescript', ...(id.endsWith('.tsx') ? ['jsx'] : [])]
        })
        const counted = instrumenter.instrumentSync(code, id)
        const report = instrumenter.lastFileCoverage()
        const name = path.relative(src, id).split(path.sep).join('__')
        fs.writeFileSync(path.join(folder, `none-${name}.json`), JSON.stringify({ [id]: report }))
        return { code: counted, map: null }
      }
    }
  ]
}
