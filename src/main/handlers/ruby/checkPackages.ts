import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import checkBundle from './checkBundle'
import { packagesPlace } from './packagesPlace'
import type { PackagesQuestion } from '../../../shared/types/packages'

/** `key` stands for exactly this answer: a yes to it is not a yes to other packages or another folder */
export type MissingPackages = Omit<PackagesQuestion, 'id'> & { key: string }

export type PackagesCheck =
  | { state: 'ready' }
  | { state: 'missing'; missing: MissingPackages }
  /** The check itself failed (no Gemfile, another Ruby version…), so there is nothing to ask */
  | { state: 'failed'; error: string }

// What `bundle check` prints when installing is what is left to do
export const MISSING =
  /The following gems are missing|Install missing gems with|can't satisfy your Gemfile's dependencies|is not yet checked out/
const MISSING_GEM = /^\s*\* (\S+) \((.+)\)\s*$/gm
const GEMFILE_GEM = /^[ \t]*gem[ \t(]+(['"])([\w.-]+)\1/gm

const read = (file: string): Promise<string> => fs.readFile(file, 'utf8').catch(() => '')

/** Whether a project's packages are all there. Installs nothing. */
export async function checkPackages(
  projectPath: string,
  rubyCommand: string
): Promise<PackagesCheck> {
  const check = await checkBundle(projectPath, rubyCommand)
  if (check.success) return { state: 'ready' }
  const printed = [check.error, check.output].filter(Boolean).join('\n')
  if (!MISSING.test(printed)) return { state: 'failed', error: printed || 'unknown error' }

  const [gemfile, lock, place] = await Promise.all([
    read(path.join(projectPath, 'Gemfile')),
    read(path.join(projectPath, 'Gemfile.lock')),
    packagesPlace(rubyCommand, projectPath)
  ])
  const asked = [...new Set([...gemfile.matchAll(GEMFILE_GEM)].map((match) => match[2]))]
  const listed = [...printed.matchAll(MISSING_GEM)]
  const missing = [...new Set(listed.map((match) => match[1]))]
  const exact = missing.length > 0
  const names = exact
    ? [...asked.filter((n) => missing.includes(n)), ...missing.filter((n) => !asked.includes(n))]
    : asked
  const versions = listed.map((match) => `${match[1]} ${match[2]}`).sort()
  const key = createHash('sha256')
    .update(JSON.stringify([projectPath, rubyCommand, place, versions, gemfile, lock]))
    .digest('hex')
  return { state: 'missing', missing: { names, exact, place, key } }
}
