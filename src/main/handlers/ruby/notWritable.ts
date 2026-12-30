import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { packagesPlace } from './packagesPlace'

// Bundler's own words; it wraps them, also inside a path with a space. Its full disk and its
// "read from" use the same first sentence, and are something else.
const BUNDLER =
  /trying to (?:write to|create|delete) `([^`]+)`\. (?:It is likely that you need to grant|File system is read-only|Underlying OS system call raised an EPERM)/
const RUBYGEMS = /You don't have write permissions for the (.+?) directory\./
const SYSTEM = /Permission denied @ \w+ - (.+)/

/** What an install was not allowed to write, by what it printed; null when it failed for another reason */
function blockedPath(printed: string): string | null {
  const oneLine = printed.replace(/\s+/g, ' ')
  const match = BUNDLER.exec(oneLine) ?? RUBYGEMS.exec(oneLine) ?? SYSTEM.exec(printed)
  return match && match[1].trim()
}

const exists = (file: string): Promise<boolean> =>
  fs.access(file).then(
    () => true,
    () => false
  )
const locked = async (file: string): Promise<boolean> =>
  (await exists(file)) &&
  (await fs.access(file, constants.W_OK).then(
    () => false,
    () => true
  ))

/** The file or folder itself, or the closest one above it that is there */
async function closest(file: string): Promise<string> {
  let at = file
  while (!(await exists(at)) && path.dirname(at) !== at) at = path.dirname(at)
  return at
}

/**
 * When an install failed because a folder must not be written: which one, and what to do about
 * it, as the end of "Raider couldn't install the packages: ". Null for any other failure.
 */
export async function notWritable(
  printed: string,
  projectPath: string,
  rubyCommand: string
): Promise<string | null> {
  const blocked = blockedPath(printed)
  if (blocked === null) return null
  const place = (await packagesPlace(rubyCommand, projectPath))?.folder
  // The whole package folder when that is locked: with only a part of it opened, the next
  // install would stop at the next part
  const inPlace = place !== undefined && blocked.startsWith(place + path.sep)
  let folder = place
  if (path.isAbsolute(blocked) && !(inPlace && (await locked(place)))) {
    folder = await closest(blocked)
  }
  return `it isn't allowed to write to ${folder ?? 'the folder they go to'}. Give your user account permission to change that folder and everything in it, or ask whoever looks after this computer. Then run the tests again.`
}
