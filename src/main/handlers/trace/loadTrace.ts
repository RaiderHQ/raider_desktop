import { readFile } from 'fs/promises'
import { appState } from '../appState'
import { activationSettled } from '../project/setActiveProject'
import { isSafeTraceId } from './traceId'
import { existingTraceFile, projectTracesRoot } from './tracePaths'
import type { TraceStep } from '@foundation/Types/traceStep'

/** 'load-trace': the recorded trace of a test of the active project. */
export default async (testId: string): Promise<{ success: boolean; trace?: TraceStep[] }> => {
  // The id names a file in the traces folder: never a path that leaves it
  if (!isSafeTraceId(testId)) return { success: false }
  try {
    await activationSettled()
    const { projectPath } = appState
    if (!projectPath) return { success: false }
    const jsonPath = existingTraceFile(await projectTracesRoot(projectPath), testId)
    if (!jsonPath) return { success: false }

    const content = await readFile(jsonPath, 'utf-8')
    const trace: TraceStep[] = JSON.parse(content)

    return { success: true, trace }
  } catch {
    return { success: false }
  }
}
