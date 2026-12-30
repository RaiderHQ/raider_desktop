import { appState } from '../appState'
import { safeExec } from '../../utils/safeExec'
import { isValidRubyCommand } from '../../utils/rubyCommand'
import type { PackagesPlace } from '../../../shared/types/packages'

const MARK = 'raider-place:'
// No $, backtick or double quote: it stands in double quotes, for sh and for cmd
const script = (folder: string, shared: string): string =>
  `puts '${MARK}' + JSON.generate([RUBY_VERSION, ${folder}, ${shared}])`
// `gem install` turns to the user's own folder when Ruby's can't be written. `bundle install`
// doesn't: it stops with an error then.
const GEM_INSTALL_DIR =
  '(Gem.respond_to?(:default_user_install) && Gem.default_user_install) ? Gem.user_dir : Gem.dir'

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
  const [load, ask] = projectPath
    ? ['-rbundler -rjson', script('Bundler.bundle_path.to_s', 'Gem.dir')]
    : ['-rjson', script(GEM_INSTALL_DIR, GEM_INSTALL_DIR)]
  const result = await safeExec(`${rubyCommand} ${load} -e "${ask}"`, {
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
