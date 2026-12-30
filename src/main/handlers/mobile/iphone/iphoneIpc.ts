import type { IphoneChange, IphoneSettings } from '@shared/types/iphone'
import { resolve } from 'path'
import { safeError } from '../../../utils/safeLog'
import { activeProject } from '../../project/activeProject'
import { readDeviceSettings } from '../deviceFiles'
import { deviceTools, type DeviceTools } from '../tools'
import { listIphones } from './phones'
import { readIosApp } from './appFile'
import { readProjectRuby } from './projectLines'
import { chosenIphone, saveChoice } from './store'
import { listTeams } from './teams'

const NOT_OPEN = 'This project is not open.'
const NOT_READ = 'The iPhones could not be read.'
const NOT_SAVED = 'The iPhone could not be saved.'

/** The app a yes to deleting it would be for */
async function testedApp(project: string, tools: DeviceTools): Promise<IphoneSettings['app']> {
  const path = (await readDeviceSettings(project))?.ios?.app
  if (!path) return null
  const app = await readIosApp(tools, resolve(project, path.replace(/^~(?=\/)/, tools.home)))
  return app && { id: app.bundleId, name: app.name }
}

/** 'get-iphone-settings': the connected iPhones, and which one the open project uses */
export async function getIphoneSettingsHandler(
  projectPath: unknown,
  overrides?: Partial<DeviceTools>
): Promise<IphoneSettings | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  try {
    const tools = await deviceTools(overrides)
    const [phones, teams, chosen, ruby, app] = await Promise.all([
      listIphones(tools),
      listTeams(tools),
      chosenIphone(project),
      readProjectRuby(project),
      testedApp(project, tools)
    ])
    return { phones, teams, chosen, app, picturesShowOtherApps: ruby.picturesShowOtherApps }
  } catch (error) {
    safeError('get-iphone-settings failed:', error)
    return { error: NOT_READ }
  }
}

function parseChange(value: unknown): IphoneChange | null {
  if (typeof value !== 'object' || value === null) return null
  const { udid, team, fresh, app } = value as Record<string, unknown>
  if (udid === null || typeof udid === 'string') return { udid }
  if (typeof team === 'string') return { team }
  if (typeof fresh !== 'boolean') return null
  return { fresh, ...(typeof app === 'string' && { app }) }
}

/** 'save-iphone-choice': only a phone and a team that this computer has are taken */
export async function saveIphoneChoiceHandler(
  projectPath: unknown,
  value: unknown,
  overrides?: Partial<DeviceTools>
): Promise<{ ok: true } | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  const change = parseChange(value)
  if (!change) return { error: NOT_SAVED }
  try {
    const tools = await deviceTools(overrides)
    if ('udid' in change) {
      if (change.udid === null) {
        await saveChoice(project, null)
        return { ok: true }
      }
      const phone = (await listIphones(tools)).find(({ udid }) => udid === change.udid)
      if (!phone) return { error: NOT_SAVED }
      const { udid, name } = phone
      const team = (await chosenIphone(project))?.team
      // Another phone starts with its data kept, whatever was chosen for the last one
      await saveChoice(project, { udid, name, fresh: false, ...(team && { team }) })
      return { ok: true }
    }
    const chosen = await chosenIphone(project)
    if (!chosen) return { error: NOT_SAVED }
    if ('team' in change && !(await listTeams(tools)).some(({ id }) => id === change.team))
      return { error: NOT_SAVED }
    if ('team' in change) await saveChoice(project, { ...chosen, team: change.team })
    // Without the app it was a yes for, the next run asks again
    else await saveChoice(project, { ...chosen, fresh: change.fresh, freshApp: change.app })
    return { ok: true }
  } catch (error) {
    safeError('save-iphone-choice failed:', error)
    return { error: NOT_SAVED }
  }
}
