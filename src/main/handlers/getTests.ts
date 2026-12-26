import { appState } from './appState'
import { activationSettled } from './project/setActiveProject'
import { isSafeTraceId } from './trace/traceId'
import { existingTraceFile, projectTracesRoot } from './trace/tracePaths'
import type { Test } from '@foundation/Types/test'

/** 'get-tests': the active project's recorded tests, with their steps. */
export default async (): Promise<Test[]> => {
  // Wait for a project switch to finish, so the previous project's tests are never shown
  await activationSettled()
  const { projectPath } = appState
  const tests = Array.from(appState.tests.values())
  if (!projectPath) return tests
  const tracesRoot = await projectTracesRoot(projectPath)
  for (const test of tests) {
    if (!test.hasTrace && isSafeTraceId(test.id) && existingTraceFile(tracesRoot, test.id)) {
      test.hasTrace = true
    }
  }
  return tests
}
