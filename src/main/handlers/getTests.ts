import { appState } from './appState'
import { activationSettled } from './project/setActiveProject'
import { isSafeTraceId } from './trace/traceId'
import { existingTraceFile, projectTracesRoot } from './trace/tracePaths'
import type { Test } from '@foundation/Types/test'

/** 'get-tests': the active project's recorded tests, with their steps. */
export default async (): Promise<Test[]> => {
  // Wait for a project switch to finish, so the previous project's tests are never shown
  await activationSettled()
  let projectPath = appState.projectPath
  let tracesRoot = projectPath && (await projectTracesRoot(projectPath))
  // Another project may have opened while the folder was looked up
  while (projectPath !== appState.projectPath) {
    projectPath = appState.projectPath
    tracesRoot = projectPath && (await projectTracesRoot(projectPath))
  }
  // Read only now, with nothing awaited after it, so the list is the current one
  const tests = Array.from(appState.tests.values())
  if (!tracesRoot) return tests
  for (const test of tests) {
    if (!test.hasTrace && isSafeTraceId(test.id) && existingTraceFile(tracesRoot, test.id)) {
      test.hasTrace = true
    }
  }
  return tests
}
