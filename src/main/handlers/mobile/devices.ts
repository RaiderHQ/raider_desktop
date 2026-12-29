// The simulators and emulators on this computer. Everything here answers "none" when the
// platform's tools aren't installed: a device's name can always be typed instead.

import { execFile } from 'child_process'
import { constants } from 'fs'
import { access, readFile } from 'fs/promises'
import { homedir } from 'os'
import { isAbsolute, join } from 'path'
import type { MobileDevice, MobileOs } from '@shared/types/mobile'
import { safeWarn } from '../../utils/safeLog'

/** Runs a program with its arguments as they are (no shell) and gives its stdout */
export type RunTool = (file: string, args: string[]) => Promise<string>

export interface DeviceTools {
  run: RunTool
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
}

const runTool: RunTool = (file, args) =>
  new Promise((resolve, reject) => {
    // The first simctl call after a restart starts Apple's simulator service, which is slow
    const options = { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }
    execFile(file, args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })

const defaultTools = (): DeviceTools => ({
  run: runTool,
  env: process.env,
  home: homedir(),
  platform: process.platform
})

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
  await run('/usr/bin/xcode-select', ['-p'])
  return parseSimulators(
    await run('/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '--json'])
  )
}

/** The Android SDK's emulator program, or null when there is none */
export async function findEmulator({
  env,
  home
}: Pick<DeviceTools, 'env' | 'home'>): Promise<string | null> {
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(home, 'Library', 'Android', 'sdk')]
  for (const root of roots) {
    if (!root || !isAbsolute(root)) continue
    const emulator = join(root, 'emulator', 'emulator')
    const found = await access(emulator, constants.X_OK).then(
      () => true,
      () => false
    )
    if (found) return emulator
  }
  return null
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
  const emulator = await findEmulator(tools)
  if (!emulator) return []
  const names = (await tools.run(emulator, ['-list-avds']))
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
  const tools = { ...defaultTools(), ...overrides }
  try {
    return await (os === 'ios' ? listSimulators(tools) : listEmulators(tools))
  } catch (error) {
    safeWarn(`Listing the ${os} devices failed:`, error instanceof Error ? error.message : error)
    return []
  }
}

/** 'list-mobile-devices' */
export async function listMobileDevicesHandler(os: unknown): Promise<MobileDevice[]> {
  return os === 'ios' || os === 'android' ? listDevices(os) : []
}
