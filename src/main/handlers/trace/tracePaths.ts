import { app } from 'electron'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { realpath } from 'fs/promises'
import { join, resolve } from 'path'
import { isSafeTraceId } from './traceId'

/** Where one test's recorded trace is kept: the list of entries, and a folder of pictures. */
export interface TracePaths {
  root: string
  jsonPath: string
  pictureDir: string
}

const pathsIn = (root: string, testId: string): TracePaths => {
  // Callers check the id first; this keeps an unsafe one from ever becoming a path
  if (!isSafeTraceId(testId)) throw new Error('Invalid test id')
  return { root, jsonPath: join(root, `${testId}.trace.json`), pictureDir: join(root, testId) }
}

/**
 * The folder of a project's recorded traces. A copied project has the same test ids as its
 * original, so the project's real path is part of where its traces are.
 */
export async function projectTracesRoot(projectPath: string): Promise<string> {
  const real = await realpath(projectPath).catch(() => resolve(projectPath))
  const key = createHash('sha256').update(real).digest('hex').slice(0, 32)
  return join(app.getPath('userData'), 'project-traces', key)
}

export const tracePaths = async (projectPath: string, testId: string): Promise<TracePaths> =>
  pathsIn(await projectTracesRoot(projectPath), testId)

/**
 * Where traces were kept before they were per project, by test id alone. Only ever read:
 * nothing says which project such a trace belongs to, so it is never changed or deleted.
 */
export const sharedTracePaths = (testId: string): TracePaths =>
  pathsIn(join(app.getPath('userData'), 'traces'), testId)

/** The file to read a test's trace from: the project's own, else the old shared one, else null. */
export function existingTraceFile(projectRoot: string, testId: string): string | null {
  const candidates = [pathsIn(projectRoot, testId), sharedTracePaths(testId)]
  return candidates.find(({ jsonPath }) => existsSync(jsonPath))?.jsonPath ?? null
}
