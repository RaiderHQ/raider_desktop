import { appState } from '../appState'
import { safeExec } from '../../utils/safeExec'
import { isValidRubyCommand } from '../../utils/rubyCommand'
import type { PackagesPlace } from '../../../shared/types/packages'

const MARK = 'raider-place:'
// No $, backtick or double quote: it stands in double quotes, for sh and for cmd
const script = (folder: string): string =>
  `puts '${MARK}' + JSON.generate([RUBY_VERSION, ${folder}, Gem.dir])`

/**
 * Where packages go: with a project, where Bundler puts that project's (its own settings can
 * name a folder); without one, where `gem install` puts them. Reads only. Null when Ruby
 * doesn't answer.
 */
export async function packagesPlace(
  rubyCommand: string,
  projectPath?: string
): Promise<PackagesPlace | null> {
  if (!isValidRubyCommand(rubyCommand)) return null
  const [load, folder] = projectPath
    ? ['-rbundler -rjson', 'Bundler.bundle_path.to_s']
    : ['-rjson', 'Gem.dir']
  const result = await safeExec(`${rubyCommand} ${load} -e "${script(folder)}"`, {
    ...(projectPath ? { cwd: projectPath } : {}),
    timeout: 20_000
  })
  const line = result.stdout.split(/\r?\n/).find((text) => text.startsWith(MARK))
  if (result.exitCode !== 0 || !line) return null
  try {
    const [rubyVersion, where, own] = JSON.parse(line.slice(MARK.length)) as unknown[]
    if (typeof rubyVersion !== 'string' || typeof where !== 'string' || !where) return null
    return { rubyVersion, folder: where, shared: where === own }
  } catch {
    return null
  }
}

/**
 * 'get-packages-place': for the open project, or for the packages Raider itself needs. While
 * those are missing the window has only the part before `ruby` ('' for a plain one).
 */
export async function packagesPlaceHandler(
  rubyCommand: unknown,
  forProject: unknown
): Promise<PackagesPlace | null> {
  if (typeof rubyCommand !== 'string') return null
  if (forProject === true) {
    return appState.projectPath ? packagesPlace(rubyCommand, appState.projectPath) : null
  }
  return packagesPlace(isValidRubyCommand(rubyCommand) ? rubyCommand : `${rubyCommand} ruby`.trim())
}
