// Notes on disk that name a running program. A number alone can belong to another program by the
// time a note is read, so it goes with the time the program started.

import { execFile } from 'child_process'
import { promisify } from 'util'

const run = promisify(execFile)

/** `ps` arguments and environment for the start time, the same whatever the user's language */
export const START_ENV = { LC_ALL: 'C', TZ: 'UTC' }
export const startArgs = (pid: number): string[] => ['-p', String(pid), '-o', 'lstart=']

// On Linux the time is worked out from the clock, and can come out a second off
const SLACK_MS = 2000

async function startTime(pid: number): Promise<string | null> {
  if (process.platform === 'win32') return null
  try {
    const env = { ...process.env, ...START_ENV }
    const { stdout } = await run('/bin/ps', startArgs(pid), { env, timeout: 5000 })
    return stdout.trim() || null
  } catch {
    return null
  }
}

/** What a note says about `pid` */
export const processNote = async (pid: number): Promise<string> =>
  [pid, await startTime(pid)].filter(Boolean).join(' ')

const exists = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether the program that `note` names still runs */
export async function isNotedRunning(note: string): Promise<boolean> {
  const [, number, started] = note.trim().match(/^(\d{1,10})(?: (.+))?$/) ?? []
  const pid = Number(number)
  if (!pid || !exists(pid)) return false
  const now = started && (await startTime(pid))
  if (!started || !now) return true
  const apart = Math.abs(Date.parse(now) - Date.parse(started))
  return Number.isNaN(apart) || apart <= SLACK_MS
}
