import { realpath, stat } from 'fs/promises'
import type { DeviceEdit, DeviceSettings, DeviceSettingsChange } from '@shared/types/mobile'
import { safeError } from '../../utils/safeLog'
import { queueConfigWrite } from '../config/projectSettings'
import { activeProject } from '../project/activeProject'
import { assertRealInside, writeFileAtomic } from '../tests/sidecar'
import {
  detectMobilePlatform,
  writeDeviceFields,
  writeKeepMessages,
  writeRunOn
} from './capabilitiesFile'
import { capabilitiesPath, configPath, readDeviceSettings, readSettingsFile } from './deviceFiles'

const NOT_OPEN = 'This project is not open.'
const NOT_READ = 'The device settings could not be read.'
const NOT_SAVED = 'The device settings could not be saved.'
const EDITABLE: Array<keyof DeviceEdit> = ['deviceName', 'platformVersion', 'app']
const MAX_VALUE = 1024

type SaveResult = { ok: true } | { error: string }

/** 'get-device-settings': the open project's device settings */
export async function getDeviceSettingsHandler(
  projectPath: unknown
): Promise<DeviceSettings | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  try {
    const settings = await queueConfigWrite(project, () => readDeviceSettings(project))
    return settings ?? { error: NOT_READ }
  } catch (error) {
    safeError('get-device-settings failed:', error)
    return { error: NOT_READ }
  }
}

function parseChange(change: unknown): DeviceSettingsChange | null {
  if (typeof change !== 'object' || change === null) return null
  const { block, edit, runOn, keepsMessages } = change as Record<string, unknown>
  if (keepsMessages !== undefined) return keepsMessages === true ? { keepsMessages } : null
  if (runOn !== undefined) return runOn === 'ios' || runOn === 'android' ? { runOn } : null
  if (block !== 'top' && block !== 'ios' && block !== 'android') return null
  if (typeof edit !== 'object' || edit === null || Array.isArray(edit)) return null
  const clean: DeviceEdit = {}
  for (const [key, value] of Object.entries(edit)) {
    if (!EDITABLE.includes(key as keyof DeviceEdit) || typeof value !== 'string') return null
    // An emulator can have no version that is known: then the old device's must go
    if (value.trim() === '' && key !== 'platformVersion') return null
    if (value.length > MAX_VALUE) return null
    clean[key as keyof DeviceEdit] = value
  }
  return Object.keys(clean).length > 0 ? { block, edit: clean } : null
}

/**
 * 'save-device-settings': one device's fields, the platform a cross-platform project runs on, or
 * that an iPhone's messages stay open
 */
export async function saveDeviceSettingsHandler(
  projectPath: unknown,
  change: unknown
): Promise<SaveResult> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  const parsed = parseChange(change)
  if (!parsed) return { error: NOT_SAVED }
  try {
    // The project's other config writers wait in the same queue
    return await queueConfigWrite(project, () => applyChange(project, parsed))
  } catch (error) {
    safeError('save-device-settings failed:', error)
    return { error: NOT_SAVED }
  }
}

/** Replaces the file's text, keeping its mode; never through a link that leaves the project */
async function replaceFile(project: string, path: string, text: string): Promise<void> {
  await assertRealInside(project, path)
  // The file behind a link inside the project, so the link stays one
  const target = await realpath(path).catch(() => path)
  const mode = await stat(target).then(
    (info) => info.mode,
    () => undefined
  )
  await writeFileAtomic(target, text, { mode })
}

async function applyChange(project: string, change: DeviceSettingsChange): Promise<SaveResult> {
  const capsPath = capabilitiesPath(project)
  const caps = await readSettingsFile(capsPath)
  const platform = caps === null ? null : detectMobilePlatform(caps)
  if (caps === null || !platform) return { error: NOT_SAVED }
  if ('runOn' in change) {
    if (platform !== 'cross_platform') return { error: NOT_SAVED }
    const path = configPath(project)
    await replaceFile(project, path, writeRunOn(await readSettingsFile(path), change.runOn))
    return { ok: true }
  }
  if ('keepsMessages' in change) {
    if (platform === 'android') return { error: NOT_SAVED }
    const text = writeKeepMessages(caps, platform === 'ios' ? 'top' : 'ios')
    await replaceFile(project, capsPath, text)
    return { ok: true }
  }
  // A single-platform file has only its top block; a cross-platform one only ios and android
  if ((platform === 'cross_platform') === (change.block === 'top')) return { error: NOT_SAVED }
  await replaceFile(project, capsPath, writeDeviceFields(caps, change.block, change.edit))
  return { ok: true }
}
