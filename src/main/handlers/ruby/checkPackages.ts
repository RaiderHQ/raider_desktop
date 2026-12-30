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

// Bundler lists all that is missing only when Gemfile.lock names it: 'aa-1.0, bb-2.0 in <source>
// nor cc-1.0 in <source>'
const LISTED = /Could not find (.+)/
const LISTED_GEM = /^([\w.-]+?)-(\d+(?:\.\w+)*(?:-.+)?)$/
const GEMFILE_GEM = /^[ \t]*gem[ \t(]+(['"])([\w.-]+)\1/gm

/** The missing packages with their versions; empty when Bundler doesn't list them all */
function listedGems(printed: string): { name: string; version: string }[] {
  const gems = (LISTED.exec(printed)?.[1] ?? '')
    .split(' nor ')
    .flatMap((part) => part.replace(/ in .*$/, '').split(', '))
    .map((gem) => LISTED_GEM.exec(gem))
  if (gems.includes(null)) return []
  return gems.flatMap((gem) => (gem ? [{ name: gem[1], version: gem[2] }] : []))
}

const read = (file: string): Promise<string> => fs.readFile(file, 'utf8').catch(() => '')

/** Whether a project's packages are all there. Installs, downloads and changes nothing. */
export async function checkPackages(
  projectPath: string,
  rubyCommand: string
): Promise<PackagesCheck> {
  const check = await checkBundle(projectPath, rubyCommand)
  if (check.success) return { state: 'ready' }
  const printed = check.error || check.output || ''
  if (!check.missing) return { state: 'failed', error: printed || 'unknown error' }

  const [gemfile, lock, place] = await Promise.all([
    read(path.join(projectPath, 'Gemfile')),
    read(path.join(projectPath, 'Gemfile.lock')),
    packagesPlace(rubyCommand, projectPath)
  ])
  const asked = [...new Set([...gemfile.matchAll(GEMFILE_GEM)].map((match) => match[2]))]
  const listed = listedGems(printed)
  const missing = [...new Set(listed.map((gem) => gem.name))]
  const exact = missing.length > 0
  const names = exact
    ? [...asked.filter((n) => missing.includes(n)), ...missing.filter((n) => !asked.includes(n))]
    : asked
  const versions = listed.map((gem) => `${gem.name} ${gem.version}`).sort()
  const key = createHash('sha256')
    .update(JSON.stringify([projectPath, rubyCommand, place, versions, gemfile, lock]))
    .digest('hex')
  return { state: 'missing', missing: { names, exact, place, key } }
}
