import { join } from 'path'
import { mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { randomUUID } from 'crypto'
import { appState } from '../appState'
import { toRecordableUrl } from '../../../shared/recordUrl'
import { forgetPageSecrets } from './pageSecrets'
import type { StartRecordingResult } from '../../../shared/types/mobileScreen'
import { startPhoneRecording } from '../mobile/recorder/recorder'

/** The recorder webview's preload; the window guards pin every webview to it. */
export const RECORDER_PRELOAD = join(__dirname, '../preload/recorderPreload.js')

type WebsiteResult = Pick<StartRecordingResult, 'success' | 'url' | 'preloadPath' | 'reason'>

function startWebsiteRecording(): WebsiteResult {
  const saved = appState.sessionUrl ?? appState.recorderSettings.baseUrl
  // Nothing to open: the renderer tells the user to set a URL
  if (!saved) return { success: false, url: '', preloadPath: '' }
  // An address without a scheme gets https://, as Quick record does
  const url = toRecordableUrl(saved)
  if (!url) return { success: false, url: '', preloadPath: '', reason: 'unsupportedUrl' }

  // Create trace temp directory
  const traceDir = join(tmpdir(), 'raider-traces', randomUUID())
  mkdirSync(traceDir, { recursive: true })
  appState.activeTraceDir = traceDir
  forgetPageSecrets()

  // Return the URL and preload path so the renderer can create an embedded webview
  const preloadPath = RECORDER_PRELOAD

  appState.mainWindow?.webContents.send('recording-started', url)

  return { success: true, url, preloadPath }
}

/**
 * 'start-recording-main': opens what the project tests. `testOs` is the system the steps that
 * stay were recorded on (null: a website); absent when none stay.
 */
async function startRecordingMain(testOs?: unknown): Promise<StartRecordingResult> {
  const { projectPath, layout } = appState
  const known = testOs === 'ios' || testOs === 'android' || testOs === null ? testOs : undefined
  const nothing = { url: '', preloadPath: '' }
  if (layout?.automation !== 'appium' || !projectPath) {
    return known
      ? { success: false, ...nothing, phoneError: 'otherPlatform' }
      : startWebsiteRecording()
  }
  const result = await startPhoneRecording(projectPath, known)
  if (!result.success) {
    return 'checks' in result
      ? { success: false, ...nothing, checks: result.checks }
      : { success: false, ...nothing, phoneError: result.error }
  }
  appState.mainWindow?.webContents.send('recording-started', '', result.os)
  return { success: true, ...nothing, os: result.os }
}

export { startWebsiteRecording }
export default startRecordingMain
