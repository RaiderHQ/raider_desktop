import { readFile, stat } from 'fs/promises'
import { join } from 'path'
import type { DeviceFields, DeviceSettings, MobileOs } from '@shared/types/mobile'
import { detectMobilePlatform, readDeviceFields, readRunOn } from './capabilitiesFile'
import { passedOptions } from './recorder/capabilities'

export const capabilitiesPath = (project: string): string =>
  join(project, 'config', 'capabilities.yml')
export const configPath = (project: string): string => join(project, 'config', 'config.yml')

// Settings files are a few hundred bytes; anything larger is not one
const FILE_LIMIT = 1024 * 1024

/**
 * A settings file's text, or null when there is none. Bytes that aren't UTF-8 are refused
 * rather than replaced, since a save writes the whole text back.
 */
export async function readSettingsFile(path: string): Promise<string | null> {
  try {
    if ((await stat(path)).size > FILE_LIMIT) throw new Error(`Too large: ${path}`)
    const bytes = await readFile(path)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** A mobile project's device settings, or null when its files don't hold any */
export async function readDeviceSettings(project: string): Promise<DeviceSettings | null> {
  const caps = await readSettingsFile(capabilitiesPath(project))
  const platform = caps === null ? null : detectMobilePlatform(caps)
  if (caps === null || !platform) return null
  const messages =
    platform !== 'android' &&
    passedOptions(caps, platform === 'ios' ? 'top' : 'ios').autoDismissAlerts === true
      ? ({ closesMessages: true } as const)
      : {}
  if (platform !== 'cross_platform') {
    const fields = readDeviceFields(caps, 'top')
    return fields && { platform, runOn: platform, [platform]: fields, ...messages }
  }
  const ios = readDeviceFields(caps, 'ios')
  const android = readDeviceFields(caps, 'android')
  if (!ios || !android) return null
  const runOn = readRunOn(await readSettingsFile(configPath(project)))
  return { platform, runOn, ios, android, ...messages }
}

/** The device a run uses: the platform it runs on, and that platform's settings; null without one */
export function activeDevice(
  settings: DeviceSettings
): { os: MobileOs; fields: DeviceFields } | null {
  if (!settings.runOn) return null
  const fields = settings[settings.runOn]
  return { os: settings.runOn, fields: fields ?? { deviceName: '', platformVersion: '', app: '' } }
}
