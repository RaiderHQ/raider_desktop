// The simulators and emulators on this computer. Everything here answers "none" when the
// platform's tools aren't installed: a device's name can always be typed instead.

import { readFile } from 'fs/promises'
import { isAbsolute, join } from 'path'
import type { DeviceFields, MobileDevice, MobileOs } from '@shared/types/mobile'
import { safeWarn } from '../../utils/safeLog'
import { deviceTools, findAndroidSdk, systemProgram, type DeviceTools } from './tools'

const newestFirst = (a: MobileDevice, b: MobileDevice): number =>
  b.version.localeCompare(a.version, 'en', { numeric: true })

/** The iOS simulators in `simctl list devices available --json`; watches and TVs left out */
export function parseSimulators(json: string): MobileDevice[] {
  const runtimes = (JSON.parse(json) as { devices?: Record<string, unknown> })?.devices ?? {}
  const devices = Object.entries(runtimes).flatMap(([runtime, list]) => {
    const version = runtime.match(/\.iOS-(\d+)-(\d+)/)
    if (!version || !Array.isArray(list)) return []
    return list.flatMap((entry): MobileDevice[] => {
      const { name, udid, isAvailable } = (entry ?? {}) as Record<string, unknown>
      if (typeof name !== 'string' || typeof udid !== 'string' || isAvailable === false) return []
      return [{ os: 'ios', id: udid, name, version: `${version[1]}.${version[2]}` }]
    })
  })
  return devices.sort(newestFirst)
}

async function listSimulators({ run, platform }: DeviceTools): Promise<MobileDevice[]> {
  if (platform !== 'darwin') return []
  // Without Apple's developer tools xcrun opens a system dialog to install them; this doesn't
  await run(systemProgram('xcode-select'), ['-p'])
  return parseSimulators(
    await run(systemProgram('xcrun'), ['simctl', 'list', 'devices', 'available', '--json'])
  )
}

// Up to Android 12 each version has its own number; from 13 (API 33) on it is the level less 20
const RELEASES: Record<number, string> = {
  21: '5.0',
  22: '5.1',
  23: '6.0',
  24: '7.0',
  25: '7.1',
  26: '8.0',
  27: '8.1',
  28: '9',
  29: '10',
  30: '11',
  31: '12',
  32: '12'
}

/** The version a phone reports for an API level: 34 is Android 14. '' for one before 5.0. */
export const androidRelease = (api: number): string =>
  RELEASES[api] ?? (api >= 33 ? String(api - 20) : '')

const iniValue = (ini: string, key: string): string | undefined =>
  ini
    .split(/\r?\n/)
    .find((line) => line.split('=')[0].trim() === key)
    ?.split('=')
    .slice(1)
    .join('=')
    .trim()

/** An emulator's name and version from its config.ini, whose image folder names the API level */
export function parseEmulator(id: string, config: string): MobileDevice {
  const api = iniValue(config, 'image.sysdir.1')?.match(/android-(\d+)/)?.[1]
  return {
    os: 'android',
    id,
    name: iniValue(config, 'avd.ini.displayname') || id,
    version: api ? androidRelease(Number(api)) : ''
  }
}

const readText = (path: string): Promise<string> => readFile(path, 'utf-8').catch(() => '')

function avdHome({ env, home }: DeviceTools): string {
  if (env.ANDROID_AVD_HOME) return env.ANDROID_AVD_HOME
  if (env.ANDROID_USER_HOME) return join(env.ANDROID_USER_HOME, 'avd')
  return join(home, '.android', 'avd')
}

// The characters an emulator's name can have. The program also prints log lines among the names.
const AVD_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/

async function listEmulators(tools: DeviceTools): Promise<MobileDevice[]> {
  const sdk = await findAndroidSdk(tools)
  if (!sdk?.emulator) return []
  const names = (await tools.run(sdk.emulator, ['-list-avds']))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => AVD_NAME.test(line))
  const folder = avdHome(tools)
  const devices = await Promise.all(
    names.map(async (name) => {
      // <name>.ini says where the emulator is kept, when that isn't next to it
      const path = iniValue(await readText(join(folder, `${name}.ini`)), 'path')
      const own = path && isAbsolute(path) ? path : join(folder, `${name}.avd`)
      return parseEmulator(name, await readText(join(own, 'config.ini')))
    })
  )
  return devices.sort(newestFirst)
}

/** The simulators (iOS) or emulators (Android) on this computer, newest version first */
export async function listDevices(
  os: MobileOs,
  overrides: Partial<DeviceTools> = {}
): Promise<MobileDevice[]> {
  try {
    const tools = await deviceTools(overrides)
    return await (os === 'ios' ? listSimulators(tools) : listEmulators(tools))
  } catch (error) {
    safeWarn(`Listing the ${os} devices failed:`, error instanceof Error ? error.message : error)
    return []
  }
}

// 26 and 26.0 are the same version
const sameVersion = (a: string, b: string): boolean =>
  a.replace(/(?:\.0)+$/, '') === b.replace(/(?:\.0)+$/, '')

/**
 * The device a project's settings mean, or null when this computer has none like it. The
 * settings are only compared with the list: what is started is always the list's own id.
 */
export function matchDevice(
  devices: MobileDevice[],
  { deviceName, platformVersion }: Pick<DeviceFields, 'deviceName' | 'platformVersion'>
): MobileDevice | null {
  const named = devices.filter(({ id, name }) => name === deviceName || id === deviceName)
  return (
    named.find(({ version }) => sameVersion(version, platformVersion)) ??
    // One whose version the list doesn't know, or a project that names no version
    named.find(({ version }) => version === '' || platformVersion === '') ??
    null
  )
}

/** 'list-mobile-devices' */
export async function listMobileDevicesHandler(os: unknown): Promise<MobileDevice[]> {
  return os === 'ios' || os === 'android' ? listDevices(os) : []
}
