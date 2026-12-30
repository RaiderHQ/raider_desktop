import { spawn, type ChildProcess } from 'node:child_process'
import path from 'path'
import { ensureUtf8Locale } from '../../utils/locale'
import { interruptTree, killTree } from '../run/stopChild'
import { notWritable } from './notWritable'
import { packagesPlace } from './packagesPlace'
import { CommandType } from '@foundation/Types/commandType'

/** How a run keeps hold of an install, so that it can stop it */
export interface InstallWatch {
  /** Asked right before the install starts: true means it doesn't */
  cancelled(): boolean
  /** The install's process, which leads its own process group (not on Windows) */
  started(child: ChildProcess): void
}

// Long: a slow connection or compiler may need it, and Cancel stops the install at any time
const TIMEOUT_MINUTES = 20
const TIMEOUT_MS = TIMEOUT_MINUTES * 60_000
const GRACE_MS = 10_000

// What Bundler says about a package file that isn't whole, as a stopped install can leave one.
// From 2.6 on it removes that file itself, 2.4 mostly doesn't
const DAMAGED =
  /(?:Exception while verifying|package metadata is missing in) (.+[\\/]cache)[\\/][^\\/\n]+\.gem/

async function damagedDownload(
  printed: string,
  projectPath: string,
  rubyCommand: string
): Promise<string | null> {
  const cache = DAMAGED.exec(printed)?.[1]
  if (!cache) return null
  // Only downloads may be deleted: a project can keep its own copies, in vendor/cache
  const place = (await packagesPlace(rubyCommand, projectPath))?.folder
  if (!place || path.resolve(cache) !== path.resolve(place, 'cache')) return null
  return `a downloaded file seems to be damaged. That can happen when an installation is stopped. Run the tests again. If it still fails, ask someone to empty this folder: ${cache}.`
}

interface Ended {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

function install(
  command: string,
  cwd: string,
  watch: InstallWatch | undefined,
  timeoutMs: number
): Promise<Ended> {
  return new Promise((resolve) => {
    // Its own group: a stop has to reach the compilers and downloads below it too
    const child = spawn(command, {
      shell: true,
      cwd,
      env: ensureUtf8Locale(process.env),
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const ended: Ended = { stdout: '', stderr: '', exitCode: null, timedOut: false }
    let killTimer: NodeJS.Timeout | undefined
    const timer = setTimeout(() => {
      ended.timedOut = true
      const known = interruptTree(child)
      killTimer = setTimeout(() => killTree(child, known), GRACE_MS)
    }, timeoutMs)
    const end = (exitCode: number | null): void => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      resolve({ ...ended, exitCode })
    }
    child.stdout.setEncoding('utf8').on('data', (text: string) => (ended.stdout += text))
    child.stderr.setEncoding('utf8').on('data', (text: string) => (ended.stderr += text))
    child.on('error', (error) => {
      ended.stderr += error.message
      // Never started: 'close' may not follow
      if (child.pid === undefined) end(null)
    })
    child.on('close', end)
    watch?.started(child)
  })
}

const handler = async (
  projectPath: string,
  rubyCommand: string,
  watch?: InstallWatch,
  timeoutMs = TIMEOUT_MS
): Promise<CommandType> => {
  const fixPath = (await import('fix-path')).default
  fixPath()

  try {
    if (typeof projectPath !== 'string' || projectPath.trim() === '') {
      throw new Error('Invalid projectPath: Must be a non-empty string')
    }
    if (typeof rubyCommand !== 'string' || rubyCommand.trim() === '') {
      throw new Error('Invalid rubyCommand: A command to set the Ruby environment is required.')
    }
    if (watch?.cancelled()) return { success: false, output: '', error: 'it was cancelled.' }

    const normalizedPath = path.resolve(projectPath)
    const result = await install(
      `${rubyCommand} -S bundle install`,
      normalizedPath,
      watch,
      timeoutMs
    )
    const stdout = result.stdout.trim()
    if (result.exitCode === 0) return { success: true, output: stdout }
    if (result.timedOut) {
      return {
        success: false,
        output: stdout,
        error: `it took longer than ${TIMEOUT_MINUTES} minutes. Run the tests again to go on.`
      }
    }
    const printed = `${result.stderr}\n${result.stdout}`
    const error =
      (await notWritable(printed, normalizedPath, rubyCommand)) ||
      (await damagedDownload(printed, normalizedPath, rubyCommand)) ||
      result.stderr.trim() ||
      stdout ||
      `Bundle install failed (exit code ${result.exitCode}). Try running "bundle install" manually in the project directory.`
    return { success: false, error, output: stdout }
  } catch (e) {
    return {
      success: false,
      output: '',
      error: e instanceof Error ? e.message : String(e)
    }
  }
}

export default handler
