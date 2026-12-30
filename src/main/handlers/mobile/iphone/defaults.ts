import type { IphoneChoice } from '@shared/types/iphone'

// How long to wait after an install before the app is opened: iOS needs a moment to know it
const INSTALL_PAUSE_MS = 2000

/**
 * What Appium does on this iPhone when the project says nothing else. Without noReset Appium
 * deletes the app and its data before every session. noReset alone also leaves the app as it is,
 * so that a test would start where the last one stopped: hence the two after it.
 */
export function appiumDefaults(
  { udid, fresh }: Pick<IphoneChoice, 'udid' | 'fresh'>,
  team: string,
  takesDevice: boolean
): Record<string, unknown> {
  return {
    // Any test on this computer that names no device would get this one too, while the run
    // lasts. So it is only here for projects that can't be told in another way
    ...(!takesDevice && { 'appium:udid': udid }),
    'appium:xcodeOrgId': team,
    'appium:xcodeSigningId': 'Apple Development',
    ...(fresh
      ? { 'appium:iosInstallPause': INSTALL_PAUSE_MS }
      : {
          'appium:noReset': true,
          'appium:shouldTerminateApp': true,
          'appium:forceAppLaunch': true
        })
  }
}
