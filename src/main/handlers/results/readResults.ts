import { readFile, realpath, stat } from 'fs/promises'
import type { IpcMainInvokeEvent } from 'electron'
import { dirname, resolve, sep } from 'path'
import { findsPassword, withoutColours } from '@shared/passwordCode'
import { parseFrame } from '@shared/stackFrames'
import type { SentTraceIndex } from '@shared/types/raiderTrace'
import { appState } from '../appState'
import readFileHandler from '../io/readFile'
import { envPasswords } from './envPasswords'

const MAX_BYTES = 256 * 1024
// One check can be on several
const CODE_LINES = 6
const MAX_SAME = 20
const WANTED =
  /(?:expected: |to (?:have [a-z ]+|include) |to have attributes \{[^"\n]{0,200})"((?:[^"\\\n]|\\.)+)"/

async function readCode(
  given: string,
  project: string
): Promise<{ lines: string[]; changedAt: number } | null> {
  try {
    const root = await realpath(project)
    const file = await realpath(resolve(root, given))
    if (!file.startsWith(root + sep) || !file.endsWith('.rb')) return null
    const { size, mtimeMs } = await stat(file)
    if (size > MAX_BYTES) return null
    return { lines: (await readFile(file, 'utf-8')).split('\n'), changedAt: mtimeMs }
  } catch {
    return null
  }
}

const isCheck = (line: string): boolean => /\b(?:expect\s*\(|is_expected\b)/.test(line)

const STRINGS = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g
const count = (code: string, sign: string): number => code.split(sign).length - 1

/** Where the check begins that this line is part of; -1 when it is part of none */
function checkAt(lines: string[], at: number): number {
  let from = at
  while (from > at - CODE_LINES + 1 && from > 0 && !isCheck(lines[from] ?? '')) from--
  if (!isCheck(lines[from] ?? '')) return -1
  // Not that of the check above: each line goes on with the one before
  for (let next = from + 1; next <= at; next++) {
    const before = lines.slice(from, next).join('\n').replace(STRINGS, '')
    const isOpen = count(before, '(') > count(before, ')') || /[.,\\]\s*$/.test(before)
    if (!isOpen && !/^\s*\./.test(lines[next])) return -1
  }
  return from
}

const findsAt = (lines: string[], at: number): boolean =>
  findsPassword(lines.slice(at, at + CODE_LINES).join('\n'), lines.slice(0, at))

/** For when the line isn't known: whether a check that wants the same text finds a password */
function findsWanting(lines: string[], message: string): boolean {
  const wanted = WANTED.exec(message)?.[1]
  if (!wanted) return false
  const same = lines.map((line, i) => (line.includes(wanted) ? checkAt(lines, i) : -1))
  const checks = [...new Set(same)].filter((at) => at !== -1)
  return checks.slice(0, MAX_SAME).some((at) => findsAt(lines, at))
}

// Raider knows the steps of these, which tell more
const isRecorded = (file: unknown): boolean =>
  typeof file === 'string' &&
  [...appState.tests.values()].some(
    (test) => test.ownership === 'recorded' && test.file === file.replace(/^\.\//, '')
  )

type Failure = { message: string; backtrace?: unknown; app_frame?: unknown }

async function failedOnPassword(
  failure: Failure,
  ranAt: number,
  project: string
): Promise<boolean> {
  for (const text of [failure.backtrace, failure.app_frame].flat()) {
    const frame = typeof text === 'string' ? parseFrame(text) : null
    const code = frame && (await readCode(frame.file, project))
    if (!code) continue
    if (code.changedAt > ranAt) return findsWanting(code.lines, failure.message)
    const at = checkAt(code.lines, frame.line - 1)
    if (at !== -1) return findsAt(code.lines, at)
  }
  return false
}

/** 'read-results': a results file of a run, without the passwords in its failures */
export async function readResultsHandler(
  event: IpcMainInvokeEvent,
  file: string
): ReturnType<typeof readFileHandler> {
  const read = await readFileHandler(event, file)
  if (!read.data) return read
  try {
    const { hideIn } = envPasswords()
    const data = JSON.parse(read.data)
    const ranAt = Date.parse(data.run?.finished_at)
    for (const result of Array.isArray(data.results) ? data.results : []) {
      const failure = result?.failure
      if (typeof failure?.message !== 'string') continue
      failure.message = withoutColours(failure.message)
      if (isRecorded(result.file_path)) continue
      const finds = await failedOnPassword(failure, ranAt, dirname(dirname(file)))
      failure.message = hideIn(failure.message, finds)
    }
    return { ...read, data: JSON.stringify(data) }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
}

/** The same for a trace. It doesn't say which line failed, only the file of the test. */
export async function hideInTrace(index: SentTraceIndex): Promise<SentTraceIndex> {
  const file = index.test.identifier?.replace(/\[[\d:]+\]$/, '') ?? ''
  const recorded = isRecorded(file)
  const code = !recorded && appState.projectPath ? await readCode(file, appState.projectPath) : null
  const { hideIn } = envPasswords()
  const steps = index.steps.map((step) => {
    if (!step.error) return step
    const message = withoutColours(step.error.message)
    const shown = recorded ? message : hideIn(message, !!code && findsWanting(code.lines, message))
    return { ...step, error: { ...step.error, message: shown } }
  })
  return { ...index, steps }
}
