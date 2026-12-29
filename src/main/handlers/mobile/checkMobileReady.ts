import { get } from 'http'
import { stat } from 'fs/promises'
import { resolve } from 'path'
import type {
  DeviceFields,
  MobileCheck,
  MobileCheckId,
  MobileOs,
  MobileReadiness
} from '@shared/types/mobile'
import { safeError } from '../../utils/safeLog'
import { activeProject } from '../project/activeProject'
import { activeDevice, readDeviceSettings } from './deviceFiles'

// Generated projects connect here; the address isn't a project setting
const APPIUM_STATUS_URL = 'http://127.0.0.1:4723/status'
const NOT_OPEN = 'This project is not open.'
export const NOT_CHECKED = "Couldn't check this project."

export interface ReadyOptions {
  statusUrl?: string
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}

/** What a check looks at: the device the next run uses */
interface CheckContext {
  project: string
  os: MobileOs
  fields: DeviceFields
  statusUrl: string
  timeoutMs: number
}

type Check = (context: CheckContext) => Promise<Omit<MobileCheck, 'id'>>

/** True when anything answers; any status counts as a running server */
function answers(url: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const request = get(url, (response) => {
      response.resume()
      resolvePromise(true)
    })
    const timer = setTimeout(() => request.destroy(new Error('timeout')), timeoutMs)
    request.on('error', () => resolvePromise(false))
    request.on('close', () => clearTimeout(timer))
  })
}

const appiumRuns: Check = async ({ statusUrl, timeoutMs }) => ({
  ok: await answers(statusUrl, timeoutMs),
  detail: ''
})

/** An iOS .app is a folder, so any kind of entry counts */
const appExists: Check = async ({ project, fields: { app } }) => {
  const found = stat(resolve(project, app)).then(
    () => true,
    () => false
  )
  return { ok: app !== '' && (await found), detail: app }
}

// In the order they are shown. A new check is one more line here and in MobileCheckId.
const CHECKS: Array<[MobileCheckId, Check]> = [
  ['appium', appiumRuns],
  ['app', appExists]
]

/**
 * Whether the project's tests can run now, check by check. A run on BrowserStack uses nothing
 * on this computer, and a project whose settings can't be read is left to its own run to
 * explain: both are ready, with no checks.
 */
export async function checkMobileReady(
  project: string,
  { statusUrl = APPIUM_STATUS_URL, timeoutMs = 2000, env = process.env }: ReadyOptions = {}
): Promise<MobileReadiness> {
  if (env.TEST_ENV === 'browserstack') return { ready: true, checks: [] }
  const settings = await readDeviceSettings(project)
  if (!settings) return { ready: true, checks: [] }
  const context: CheckContext = { project, ...activeDevice(settings), statusUrl, timeoutMs }
  const checks = await Promise.all(
    CHECKS.map(async ([id, check]) => ({ id, ...(await check(context)) }))
  )
  return { ready: checks.every(({ ok }) => ok), checks }
}

/** 'check-mobile-ready': the checks, for the open project only */
export async function checkMobileReadyHandler(
  projectPath: unknown
): Promise<MobileReadiness | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  try {
    return await checkMobileReady(project)
  } catch (error) {
    safeError('check-mobile-ready failed:', error)
    return { error: NOT_CHECKED }
  }
}
