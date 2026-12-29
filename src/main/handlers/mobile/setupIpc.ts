import { app } from 'electron'
import type { AppiumSetupInfo, AppiumSetupResult, MobileOs } from '@shared/types/mobile'
import { activeProject } from '../project/activeProject'
import { isRunActive } from '../run/runner'
import { readDeviceSettings } from './deviceFiles'
import { sendMobileEvent } from './ensureReady'
import { platformsToInstall, setUpAppium, setupInfo } from './setupAppium'
import { isPhoneRecording } from './recorder/active'
import { deviceTools } from './tools'

/** The platforms the open project tests on; none when it isn't an open mobile project */
async function neededPlatforms(projectPath: unknown): Promise<MobileOs[]> {
  const project = await activeProject(projectPath)
  const settings = project && (await readDeviceSettings(project).catch(() => null))
  if (!settings) return []
  return settings.platform === 'cross_platform' ? ['ios', 'android'] : [settings.platform]
}

/** 'get-appium-setup': what Set up Appium would download, for the dialog that asks first */
export async function appiumSetupHandler(projectPath: unknown): Promise<AppiumSetupInfo | null> {
  const needed = await neededPlatforms(projectPath)
  if (needed.length === 0) return null
  const userData = app.getPath('userData')
  return setupInfo(await platformsToInstall(needed, userData), userData)
}

/** 'set-up-appium' */
export async function setUpAppiumHandler(projectPath: unknown): Promise<AppiumSetupResult> {
  const needed = await neededPlatforms(projectPath)
  if (needed.length === 0) return { error: 'failed' }
  // A run or a recording may be using the Appium that would be replaced
  if (isRunActive() || isPhoneRecording()) return { error: 'busy' }
  const result = await setUpAppium({
    tools: await deviceTools(),
    needed,
    userData: app.getPath('userData'),
    onProgress: (packages) => sendMobileEvent({ type: 'setup', packages })
  })
  if (!('error' in result && result.error === 'busy')) {
    sendMobileEvent({ type: 'setupFinished', result })
  }
  return result
}
