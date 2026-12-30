// The real iPhones that are plugged into this computer.

import type { ConnectedIphone } from '@shared/types/iphone'
import { safeWarn } from '../../../utils/safeLog'
import { systemProgram, type DeviceTools } from '../tools'
import { at, devicectl, text } from './devicectl'

const UDID = /^[0-9A-Fa-f-]{20,64}$/

/** The iPhones in `devicectl list devices`; iPads, watches and phones without a cable left out */
export function parsePhones(result: unknown): ConnectedIphone[] {
  const devices = at(result, 'devices')
  if (!Array.isArray(devices)) return []
  return devices.flatMap((device): ConnectedIphone[] => {
    const hardware = at(device, 'hardwareProperties')
    const connection = at(device, 'connectionProperties')
    const properties = at(device, 'deviceProperties')
    const udid = text(at(hardware, 'udid'))
    if (at(hardware, 'reality') !== 'physical' || at(hardware, 'deviceType') !== 'iPhone') return []
    if (at(connection, 'transportType') !== 'wired' || !UDID.test(udid)) return []
    const model = text(at(hardware, 'marketingName')) || 'iPhone'
    const phone = {
      udid,
      name: text(at(properties, 'name')) || model,
      model,
      version: text(at(properties, 'osVersionNumber'))
    }
    if (at(connection, 'pairingState') !== 'paired') return [{ ...phone, problem: 'notPaired' }]
    if (at(properties, 'developerModeStatus') !== 'enabled')
      return [{ ...phone, problem: 'developerModeOff' }]
    return [phone]
  })
}

/** Every iPhone this computer has ever been paired with, by cable or not. Null: it can't be told. */
export async function knownIphones(
  tools: DeviceTools
): Promise<Array<{ udid: string; name: string }> | null> {
  try {
    await tools.run(systemProgram('xcode-select'), ['-p'])
    const devices = at(await devicectl(tools, ['list', 'devices']), 'devices')
    if (!Array.isArray(devices)) return null
    const withoutId = devices.some((device) => {
      const hardware = at(device, 'hardwareProperties')
      const type = text(at(hardware, 'deviceType')) || 'iPhone'
      return type === 'iPhone' && !text(at(hardware, 'udid'))
    })
    if (withoutId) return null
    return devices.map((device) => ({
      udid: text(at(at(device, 'hardwareProperties'), 'udid')),
      name: text(at(at(device, 'deviceProperties'), 'name')) || 'iPhone'
    }))
  } catch {
    return null
  }
}

/** None when Apple's tools aren't installed */
export async function listIphones(tools: DeviceTools): Promise<ConnectedIphone[]> {
  if (tools.platform !== 'darwin') return []
  try {
    // Without Apple's developer tools xcrun opens a system dialog to install them; this doesn't
    await tools.run(systemProgram('xcode-select'), ['-p'])
    return parsePhones(await devicectl(tools, ['list', 'devices']))
  } catch (error) {
    safeWarn('Listing the iPhones failed:', error instanceof Error ? error.message : error)
    return []
  }
}

/** Whether the phone waits for its passcode; false when it can't be told */
export async function isLocked(
  tools: DeviceTools,
  udid: string,
  signal: AbortSignal
): Promise<boolean> {
  const args = ['device', 'info', 'lockState', '--device', udid]
  const state = await devicectl(tools, args, { signal }).catch(() => null)
  signal.throwIfAborted()
  return at(state, 'passcodeRequired') === true
}
