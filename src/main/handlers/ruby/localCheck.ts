/** The local check's own exit code for missing packages: any Ruby error exits with 1 */
export const PACKAGES_MISSING_EXIT = 7

/**
 * Ruby code (for `ruby -e`) that says whether a project's packages are all there, looking only
 * at this computer: what Bundler asks before it installs by itself. Not `bundle check`: that
 * goes online for what Gemfile.lock lacks, clones git gems and rewrites the lock. SolveFailure
 * is a project without a lock whose packages are there only in part, or too old. The settings
 * can name another Gemfile, which the bundle command follows too. A frozen project is compared
 * with its lock first: even this would clone a git gem that the lock lacks. Only a frozen one,
 * because Bundler 2.4 refuses others that are fine.
 * No $, backtick or double quote: it stands in double quotes, for sh and for cmd.
 */
export const LOCAL_CHECK = [
  "require 'bundler'",
  'begin',
  'g = Bundler.settings[:gemfile]',
  "(ENV['BUNDLE_GEMFILE'] = File.expand_path(g); Bundler.reset_settings_and_root!) if g && !g.empty?",
  'Bundler.definition.ensure_equivalent_gemfile_and_lockfile if Bundler.frozen_bundle?',
  'Bundler.definition.validate_runtime!',
  'Bundler.definition.specs',
  'rescue Bundler::GemNotFound, Bundler::GitError, Bundler::SolveFailure => e',
  'warn e.message',
  `exit ${PACKAGES_MISSING_EXIT}`,
  'rescue Bundler::BundlerError => e',
  'warn e.message',
  'exit e.status_code',
  'end'
].join('; ')
