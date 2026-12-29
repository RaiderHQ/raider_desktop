// Which phone a run would take. The tests start their own session from the project's settings
// file, and Appium goes by the name in it less than one would think: on Android it takes the
// first connected device of the same version, real phones included.

import yaml from 'js-yaml'
import type { MobileOs } from '@shared/types/mobile'
import { detectMobilePlatform } from './capabilitiesFile'
import { capabilitiesPath, readSettingsFile } from './deviceFiles'
import { findAndroidSdk, type DeviceTools } from './tools'

export type NamedDevice =
  /** One device, by its id or by an emulator's own name. Appium takes that one or none. */
  | 'exact'
  /** `udid: auto`: any iPhone that is connected, before any simulator */
  | 'anyPhone'
  /** A `udid` without a value: names nothing, and still keeps a default from being used */
  | 'blank'
  | 'none'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a settings file says about the device to use, besides its name and version */
export function readNamedDevice(capsText: string, os: MobileOs): NamedDevice {
  let root: unknown
  try {
    root = yaml.load(capsText)
  } catch {
    return 'none'
  }
  const block =
    isRecord(root) && detectMobilePlatform(capsText) === 'cross_platform' ? root[os] : root
  if (!isRecord(block)) return 'none'
  const options = isRecord(block['appium:options']) ? block['appium:options'] : {}
  const all: Record<string, unknown> = { ...block, ...options }
  const value = (name: string): unknown => all[name] ?? all[`appium:${name}`]
  const isNamed = (name: string): boolean => String(value(name) ?? '').trim() !== ''
  if (os === 'android' && isNamed('avd')) return 'exact'
  if (isNamed('udid')) {
    const auto = String(value('udid')).trim().toLowerCase() === 'auto'
    return os === 'ios' && auto ? 'anyPhone' : 'exact'
  }
  return 'udid' in all || 'appium:udid' in all ? 'blank' : 'none'
}

export async function namedDevice(project: string, os: MobileOs): Promise<NamedDevice> {
  return readNamedDevice((await readSettingsFile(capabilitiesPath(project))) ?? '', os)
}

/**
 * Whether Appium could take another Android device than `chosen`. Without a chosen one, whether
 * a real phone is connected.
 */
export function hasOtherAndroid(devices: string, chosen: string | undefined): boolean {
  // Each device is a line with its id, a tab and its state; other lines are adb's own words
  const connected = [...devices.matchAll(/^(\S+)\t(?!offline)\S/gm)].map(([, serial]) => serial)
  return connected.some((serial) =>
    chosen === undefined ? !/^emulator-\d+$/.test(serial) : serial !== chosen
  )
}

/** Only lists what is connected; nothing is asked of the devices themselves */
export async function otherAndroidConnected(
  tools: DeviceTools,
  chosen: string | undefined,
  signal: AbortSignal
): Promise<boolean> {
  const sdk = await findAndroidSdk(tools)
  if (!sdk?.adb) return false
  const list = await tools.run(sdk.adb, ['devices'], { signal, timeoutMs: 15_000 }).catch(() => '')
  signal.throwIfAborted()
  return hasOtherAndroid(list, chosen)
}
