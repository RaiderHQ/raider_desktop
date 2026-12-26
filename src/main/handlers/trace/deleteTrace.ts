import { rm } from 'fs/promises'
import { safeError } from '../../utils/safeLog'
import { isSafeTraceId } from './traceId'
import { tracePaths } from './tracePaths'

/**
 * Deletes a test's recorded trace from `projectPath`'s own traces. Pass the project the test
 * was deleted from, not the active one, which may have changed since. A trace from before
 * traces were per project stays: another project may be using it.
 */
export default async (projectPath: string, testId: string): Promise<void> => {
  if (!isSafeTraceId(testId)) {
    safeError('Refused to delete a trace for an invalid test id')
    return
  }
  try {
    const { jsonPath, pictureDir } = await tracePaths(projectPath, testId)
    await rm(jsonPath, { force: true })
    await rm(pictureDir, { recursive: true, force: true })
  } catch (error) {
    safeError(`Failed to delete trace for test ${testId}:`, error)
  }
}
