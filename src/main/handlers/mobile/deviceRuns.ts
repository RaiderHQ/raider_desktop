// Whether the simulator or emulator being recorded was closed. Only lists what runs; nothing is
// asked of a device itself.

import type { MobileOs } from '@shared/types/mobile'
import { EMULATOR_ID } from './exactDevice'
import { deviceTools, findAndroidSdk, systemProgram, type DeviceTools } from './tools'

const TIMEOUT_MS = 10_000

async function simulatorRuns(udid: string, { run }: DeviceTools): Promise<boolean> {
  const args = ['simctl', 'list', 'devices', 'booted', '--json']
  const list = await run(systemProgram('xcrun'), args, { timeoutMs: TIMEOUT_MS })
  // Fails for anything that isn't the list
  JSON.parse(list)
  return list.includes(`"${udid}"`)
}

async function emulatorRuns(udid: string, tools: DeviceTools): Promise<boolean | null> {
  const adb = (await findAndroidSdk(tools))?.adb
  if (!adb) return null
  const list = await tools.run(adb, ['devices'], { timeoutMs: TIMEOUT_MS })
  if (!/^List of devices/m.test(list)) return null
  const found = [...list.matchAll(/^([^\t\r\n]+)\t(\S+)/gm)].find(([, id]) => id === udid)
  if (!found) return false
  // An emulator that was closed stays in the list as offline for a while
  if (found[2] === 'offline') return EMULATOR_ID.test(udid) ? false : null
  return true
}

/** `udid` is what Appium calls the device. Null when it can't be told. */
export async function deviceRuns(
  os: MobileOs,
  udid: string | undefined,
  overrides: Partial<DeviceTools> = {}
): Promise<boolean | null> {
  if (!udid) return null
  try {
    const tools = await deviceTools(overrides)
    return await (os === 'ios' ? simulatorRuns(udid, tools) : emulatorRuns(udid, tools))
  } catch {
    return null
  }
}
