// Which phone a run would take. The tests start their own session from the project's settings
// file, and Appium goes by the name in it less than one would think: on Android it takes the
// first connected device of the same version, real phones included.

import yaml from 'js-yaml'
import type { MobileDevice, MobileOs } from '@shared/types/mobile'
import { detectMobilePlatform } from './capabilitiesFile'
import { activeDevice, capabilitiesPath, readDeviceSettings, readSettingsFile } from './deviceFiles'
import { settingName } from './iphone/settings'
import { findAndroidSdk, type DeviceTools } from './tools'

export type NamedDevice =
  /** One device, by its id or by an emulator's own name. Appium takes that one or none. */
  | 'exact'
  /** `udid: auto`: any iPhone that is connected, before any simulator */
  | 'anyPhone'
  /** A `udid` without a value: names nothing, and still keeps a default from being used */
  | 'blank'
  | 'none'

// Ids that an emulator gets when it starts, so any emulator can have them
export const EMULATOR_ID = /^(emulator-\d+|(localhost|127\.0\.0\.1):\d+)$/
const ANY_IPHONE = /udid['"]?\s*:\s*['"]?auto\b/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

interface Names {
  /** An emulator's own name; '' for an iPhone, whose driver knows no such setting */
  avd: string
  udid: string
  /** There is a `udid`, with or without a value */
  hasUdid: boolean
}

function namesIn(capsText: string, os: MobileOs): Names {
  const nothing = { avd: '', udid: '', hasUdid: false }
  let root: unknown
  try {
    // `json`: of two lines with the same key the last one counts, as in Ruby
    root = yaml.load(capsText, { json: true })
  } catch {
    // Ruby may still understand it, so whatever can't be ruled out counts as there
    const auto = os === 'ios' && ANY_IPHONE.test(capsText)
    return { avd: '', udid: auto ? 'auto' : '', hasUdid: true }
  }
  const block =
    isRecord(root) && detectMobilePlatform(capsText) === 'cross_platform' ? root[os] : root
  if (!isRecord(block)) return nothing
  const plain = (part: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(part).map(([key, value]) => [settingName(key), value]))
  const { options, ...outside } = plain(block)
  const all = { ...outside, ...(isRecord(options) ? plain(options) : {}) }
  const value = (name: string): string => String(all[name] ?? '').trim()
  return {
    avd: os === 'android' ? value('avd') : '',
    udid: value('udid'),
    hasUdid: 'udid' in all
  }
}

/** What a settings file says about the device to use, besides its name and version */
export function readNamedDevice(capsText: string, os: MobileOs): NamedDevice {
  const { avd, udid, hasUdid } = namesIn(capsText, os)
  if (avd) return 'exact'
  if (udid) return os === 'ios' && udid.toLowerCase() === 'auto' ? 'anyPhone' : 'exact'
  return hasUdid ? 'blank' : 'none'
}

/**
 * Whether a settings file names one device that isn't the chosen one, of the `devices` on this
 * computer. The tests then run on the file's device. Says no where it can't be known.
 */
export function namesOtherDevice(
  capsText: string,
  os: MobileOs,
  chosen: MobileDevice | null,
  devices: MobileDevice[]
): boolean {
  if (!chosen || readNamedDevice(capsText, os) !== 'exact') return false
  const { avd, udid } = namesIn(capsText, os)
  // It can be the chosen one's
  if (!avd && EMULATOR_ID.test(udid)) return false
  // The driver leaves an @ out of an emulator's name, and Apple's ids are the same in any case
  const named = avd ? avd.replace('@', '') : os === 'ios' ? udid.toLowerCase() : udid
  const same = (id: string): boolean => (os === 'ios' ? id.toLowerCase() : id) === named
  // The app saves a name and a version, so it can't tell two devices apart that share them
  return !devices.some(
    ({ id, name, version }) => same(id) && name === chosen.name && version === chosen.version
  )
}

export async function namedDevice(project: string, os: MobileOs): Promise<NamedDevice> {
  return readNamedDevice((await readSettingsFile(capabilitiesPath(project))) ?? '', os)
}

/** The systems the tests could run on: both when the project's settings don't say which */
export async function runSystems(project: string): Promise<MobileOs[]> {
  const settings = await readDeviceSettings(project)
  const os = settings && activeDevice(settings)?.os
  if (os) return [os]
  const caps = (await readSettingsFile(capabilitiesPath(project))) ?? ''
  const platform = detectMobilePlatform(caps)
  return platform === 'ios' || platform === 'android' ? [platform] : ['ios', 'android']
}

/**
 * The ids of the connected Android devices other than `chosen`, from what `adb devices` says.
 * Null when that isn't a list: no answer doesn't mean that nothing is connected.
 */
export function otherAndroids(devices: string, chosen: string | undefined): string[] | null {
  if (!/^List of devices/m.test(devices)) return null
  // Each device is a line with its id, a tab and its state. An id can have spaces. An emulator
  // that was closed stays in the list as offline for a while; a phone can come back
  const connected = [...devices.matchAll(/^([^\t\r\n]+)\t(\S+)/gm)]
    .filter(([, id, state]) => !(state === 'offline' && EMULATOR_ID.test(id)))
    .map(([, id]) => id)
  return connected.filter((id) => id !== chosen)
}

/** Only lists what is connected; nothing is asked of the devices themselves. Null: not known. */
export async function otherAndroidsConnected(
  tools: DeviceTools,
  chosen: string | undefined,
  signal: AbortSignal
): Promise<string[] | null> {
  const sdk = await findAndroidSdk(tools)
  if (!sdk?.adb) return null
  const list = await tools.run(sdk.adb, ['devices'], { signal, timeoutMs: 15_000 }).catch(() => '')
  signal.throwIfAborted()
  return otherAndroids(list, chosen)
}
