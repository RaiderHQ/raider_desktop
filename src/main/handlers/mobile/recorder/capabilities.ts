// What a recording asks Appium for: the device and app a run would use, from the project's own
// file, and nothing in it that could reach beyond the phone and the app.

import { resolve } from 'path'
import yaml from 'js-yaml'
import type { DeviceBlock, DeviceFields, MobileOs } from '@shared/types/mobile'

// Settings that change how the app starts or behaves, so a recording without them would see
// something else than the test. Everything else in the file is left out: Appium also has
// settings that name programs and files on this computer, other servers, or extra apps.
const PASSED: Record<string, 'boolean' | 'string'> = {
  autoAcceptAlerts: 'boolean',
  autoDismissAlerts: 'boolean',
  autoGrantPermissions: 'boolean',
  noReset: 'boolean',
  fullReset: 'boolean',
  language: 'string',
  locale: 'string',
  orientation: 'string',
  udid: 'string',
  bundleId: 'string',
  appPackage: 'string',
  appActivity: 'string',
  appWaitPackage: 'string',
  appWaitActivity: 'string'
}
const PLAIN = /^[\w.:/$-]{1,200}$/
// These can say several, and * for any part of a name
const SEVERAL = ['appWaitPackage', 'appWaitActivity']
const PLAIN_SEVERAL = /^[\w.:/$*,-]{1,200}$/

const DRIVER_NAMES: Record<MobileOs, string> = { ios: 'XCUITest', android: 'UiAutomator2' }

// The first session on a phone builds and installs what controls it
export const STARTUP: Record<MobileOs, Record<string, number>> = {
  ios: { wdaLaunchTimeout: 300_000, wdaConnectionTimeout: 300_000 },
  android: {
    adbExecTimeout: 120_000,
    androidInstallTimeout: 180_000,
    uiautomator2ServerInstallTimeout: 120_000,
    uiautomator2ServerLaunchTimeout: 120_000
  }
}
// How long the user can look at the phone without doing anything
const IDLE_SECONDS = 3600

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The settings in `appium:options` that a recording takes over, checked one by one */
export function passedOptions(capsText: string, block: DeviceBlock): Record<string, unknown> {
  let root: unknown
  try {
    root = yaml.load(capsText)
  } catch {
    return {}
  }
  const parent = isRecord(root) && block !== 'top' ? root[block] : root
  const options = isRecord(parent) ? parent['appium:options'] : null
  if (!isRecord(options)) return {}
  return Object.fromEntries(
    Object.entries(PASSED).flatMap(([name, type]) => {
      const value = options[name]
      if (typeof value !== type) return []
      const plain = SEVERAL.includes(name) ? PLAIN_SEVERAL : PLAIN
      return typeof value === 'string' && !plain.test(value) ? [] : [[name, value]]
    })
  )
}

export function recordingCapabilities(
  {
    os,
    fields,
    passed,
    udid
  }: { os: MobileOs; fields: DeviceFields; passed: Record<string, unknown>; udid?: string },
  project: string,
  home: string
): Record<string, unknown> {
  const { deviceName, platformVersion, app } = fields
  const options: Record<string, unknown> = {
    ...passed,
    automationName: DRIVER_NAMES[os],
    ...(deviceName && { deviceName }),
    ...(platformVersion && { platformVersion }),
    // The very device that was started. Without it Appium takes any Android phone of that
    // version that is connected, and the project's own could name a real iPhone
    ...(udid && { udid }),
    // As the project's helper does with File.expand_path
    ...(app && { app: resolve(project, app.replace(/^~(?=\/)/, home)) }),
    ...STARTUP[os],
    newCommandTimeout: IDLE_SECONDS
  }
  return {
    platformName: os === 'ios' ? 'iOS' : 'Android',
    ...Object.fromEntries(Object.entries(options).map(([name, value]) => [`appium:${name}`, value]))
  }
}
