import type { IpcMainInvokeEvent } from 'electron'
import type { Step } from '../../../shared/types/step'
import { appState } from '../appState'
import { isPhoneRecording } from '../mobile/recorder/active'
import { cancelPhoneReplay, replayStepsOnPhone } from '../mobile/recorder/recorder'
import replayInWebview, { cancelWebviewReplay } from './replayInWebview'

/** 'replay-in-webview': does the earlier steps where the recording goes on, page or phone */
export const replaySteps = (
  event: IpcMainInvokeEvent,
  steps: Step[]
): ReturnType<typeof replayInWebview> | ReturnType<typeof replayStepsOnPhone> =>
  isPhoneRecording() ? replayStepsOnPhone(steps) : replayInWebview(event, steps)

/** 'cancel-replay' */
export function cancelReplay(): { success: true } {
  if (appState.activeReplayProcess && !appState.activeReplayProcess.killed) {
    appState.activeReplayProcess.kill('SIGKILL')
    appState.activeReplayProcess = null
  }
  cancelWebviewReplay()
  cancelPhoneReplay()
  return { success: true }
}
