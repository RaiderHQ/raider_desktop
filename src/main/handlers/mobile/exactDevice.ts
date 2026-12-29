// Which phone a run would take. The tests start their own session from the project's settings
// file, and Appium goes by the name in it less than one would think: on Android it takes the
// first connected device of the same version, real phones included.

import yaml from 'js-yaml'
import type { MobileDevice, MobileOs } from '@shared/types/mobile'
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

const EMULATOR_ID = /^emulator-\d+$/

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
    root = yaml.load(capsText)
  } catch {
    return nothing
  }
  const block =
    isRecord(root) && detectMobilePlatform(capsText) === 'cross_platform' ? root[os] : root
  if (!isRecord(block)) return nothing
  const options = isRecord(block['appium:options']) ? block['appium:options'] : {}
  const all: Record<string, unknown> = { ...block, ...options }
  const value = (name: string): string => String(all[name] ?? all[`appium:${name}`] ?? '').trim()
  return {
    avd: os === 'android' ? value('avd') : '',
    udid: value('udid'),
    hasUdid: 'udid' in all || 'appium:udid' in all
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
  // An emulator gets such an id when it starts, so it can be the chosen one's
  if (!avd && EMULATOR_ID.test(udid)) return false
  // The app saves a name and a version, so it can't tell two devices apart that share them
  return !devices.some(
    ({ id, name, version }) =>
      id === (avd || udid) && name === chosen.name && version === chosen.version
  )
}

export async function namedDevice(project: string, os: MobileOs): Promise<NamedDevice> {
  return readNamedDevice((await readSettingsFile(capabilitiesPath(project))) ?? '', os)
}

/**
 * The ids of the Android devices that Appium could take instead of `chosen`. Without a chosen
 * one, those of the real phones that are connected.
 */
export function otherAndroids(devices: string, chosen: string | undefined): string[] {
  // Each device is a line with its id, a tab and its state; other lines are adb's own words
  const connected = [...devices.matchAll(/^(\S+)\t(?!offline)\S/gm)].map(([, serial]) => serial)
  return connected.filter((serial) =>
    chosen === undefined ? !EMULATOR_ID.test(serial) : serial !== chosen
  )
}

/** Only lists what is connected; nothing is asked of the devices themselves */
export async function otherAndroidsConnected(
  tools: DeviceTools,
  chosen: string | undefined,
  signal: AbortSignal
): Promise<string[]> {
  const sdk = await findAndroidSdk(tools)
  if (!sdk?.adb) return []
  const list = await tools.run(sdk.adb, ['devices'], { signal, timeoutMs: 15_000 }).catch(() => '')
  signal.throwIfAborted()
  return otherAndroids(list, chosen)
}
