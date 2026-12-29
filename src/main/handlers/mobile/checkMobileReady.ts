import { stat } from 'fs/promises'
import { resolve } from 'path'
import { app } from 'electron'
import type {
  DeviceFields,
  MobileCheck,
  MobileCheckId,
  MobileDevice,
  MobileOs,
  MobileProblems,
  MobileReadiness
} from '@shared/types/mobile'
import { safeError } from '../../utils/safeLog'
import { queueConfigWrite } from '../config/projectSettings'
import { activeProject } from '../project/activeProject'
import { ownsAppium } from './appiumServer'
import { appiumStatus, type PortState } from './appiumStatus'
import { activeDevice, readDeviceSettings } from './deviceFiles'
import { listDevices, matchDevice } from './devices'
import { appiumFolder } from './folders'
import {
  deviceTools,
  findAndroidSdk,
  findAppium,
  findJavaHome,
  findNode,
  xcodeProblem,
  type AppiumInstall,
  type DeviceTools
} from './tools'

const NOT_OPEN = 'This project is not open.'
export const NOT_CHECKED = "Couldn't check this project."

export interface ReadyOptions {
  tools?: Partial<DeviceTools>
  /** Where Set up Appium installs to */
  ownFolder?: string
  portState?: () => Promise<PortState>
  ownServer?: () => boolean
}

/** What was found on this computer for the device the next run uses */
export interface MobileFindings {
  project: string
  os: MobileOs
  fields: DeviceFields
  /** An Appium the user started. Its drivers can't be seen from here. */
  appiumAnswers: boolean
  portTaken: boolean
  node: string | null
  install: AppiumInstall | null
  hasDriver: boolean
  devices: MobileDevice[]
  device: MobileDevice | null
  tools: DeviceTools
}

type Problem<Id extends MobileCheckId> = { problem: MobileProblems[Id]; canSkip: boolean } | null

interface Check<Id extends MobileCheckId> {
  id: Id
  only?: MobileOs
  detail?: (found: MobileFindings) => string
  problem: (found: MobileFindings) => Problem<Id> | Promise<Problem<Id>>
}

// Whether Run anyway is offered: a project's own code can use an Appium on another computer,
// which has its own tools and phones, and a real phone is in no list. So everything about this
// computer can be skipped. A device without a name or an app file that is gone can't: those are
// the project's own settings, and no Appium anywhere can test with them.
const skippable = <P>(problem: P | null): { problem: P; canSkip: boolean } | null =>
  problem && { problem, canSkip: true }

const appium: Check<'appium'> = {
  id: 'appium',
  problem: ({ appiumAnswers, portTaken, node, install }) => {
    if (appiumAnswers) return null
    if (portTaken) return skippable('portTaken')
    if (!node) return skippable('noNode')
    return install ? null : skippable('notInstalled')
  }
}

const driver: Check<'driver'> = {
  id: 'driver',
  problem: ({ appiumAnswers, hasDriver }) =>
    appiumAnswers || hasDriver ? null : skippable('notInstalled')
}

const xcode: Check<'xcode'> = {
  id: 'xcode',
  only: 'ios',
  problem: async ({ tools }) => skippable(await xcodeProblem(tools))
}

const androidTools: Check<'androidTools'> = {
  id: 'androidTools',
  only: 'android',
  problem: async ({ tools }) => ((await findAndroidSdk(tools))?.adb ? null : skippable('missing'))
}

const java: Check<'java'> = {
  id: 'java',
  only: 'android',
  problem: async ({ tools }) => ((await findJavaHome(tools)) ? null : skippable('missing'))
}

const device: Check<'device'> = {
  id: 'device',
  detail: ({ fields: { deviceName, platformVersion } }) =>
    deviceName && platformVersion ? `${deviceName} (${platformVersion})` : deviceName,
  problem: (found) => {
    if (found.fields.deviceName === '') return { problem: 'notChosen', canSkip: false }
    if (found.device) return null
    return skippable(found.devices.length === 0 ? 'noneFound' : 'notFound')
  }
}

const appFile: Check<'app'> = {
  id: 'app',
  detail: ({ fields }) => fields.app,
  problem: async ({ project, fields, tools }) => {
    // Tests can start an app that is on the phone already, by its id
    if (fields.app === '') return skippable('notChosen')
    // An iOS .app is a folder, so any kind of entry counts. Ruby expands ~/ too.
    const path = fields.app.replace(/^~(?=\/)/, tools.home)
    const found = await stat(resolve(project, path)).catch(() => null)
    return found ? null : { problem: 'missing', canSkip: false }
  }
}

// In the order they are shown
const CHECKS = [appium, driver, xcode, androidTools, java, device, appFile] as const

async function runCheck<Id extends MobileCheckId>(
  { id, detail, problem }: Check<Id>,
  found: MobileFindings
): Promise<MobileCheck> {
  const wrong = await problem(found)
  const base = { id, detail: detail?.(found) ?? '' }
  // The id and its problem come from one Check, which TypeScript can't follow through a union
  return (wrong ? { ...base, ok: false, ...wrong } : { ...base, ok: true }) as MobileCheck
}

/**
 * Whether the project's tests can run now, check by check, with what was found. Starts nothing.
 * A run on BrowserStack uses nothing on this computer, and a project whose settings can't be
 * read is left to its own run to explain: both are ready, with no checks and no findings.
 */
export async function inspectMobile(
  project: string,
  {
    tools: overrides,
    ownFolder = appiumFolder(app.getPath('userData')),
    portState = appiumStatus,
    ownServer = ownsAppium
  }: ReadyOptions = {}
): Promise<MobileReadiness & { found: MobileFindings | null }> {
  const nothing = { ready: true, checks: [], found: null }
  if ((overrides?.env ?? process.env).TEST_ENV === 'browserstack') return nothing
  // After a save that is still being written, which can name another device or app
  const settings = await queueConfigWrite(project, () => readDeviceSettings(project))
  const active = settings && activeDevice(settings)
  if (!active) return nothing
  const { os, fields } = active
  const tools = await deviceTools(overrides)
  const [port, node, appiumFound, devices] = await Promise.all([
    portState(),
    findNode(tools),
    findAppium(tools, ownFolder, os),
    listDevices(os, tools)
  ])
  // The app's own server is judged by what it was installed with, like one not started yet
  const own = ownServer()
  const found: MobileFindings = {
    project,
    os,
    fields,
    appiumAnswers: port === 'appium' && !own,
    portTaken: port === 'other' && !own,
    node,
    install: appiumFound?.install ?? null,
    hasDriver: appiumFound?.hasDriver ?? false,
    devices,
    device: matchDevice(devices, fields),
    tools
  }
  const checks = await Promise.all(
    CHECKS.filter(({ only }) => only === undefined || only === os).map((check) =>
      runCheck(check as Check<MobileCheckId>, found)
    )
  )
  return { ready: checks.every(({ ok }) => ok), checks, found }
}

export async function checkMobileReady(
  project: string,
  options?: ReadyOptions
): Promise<MobileReadiness> {
  const { ready, checks } = await inspectMobile(project, options)
  return { ready, checks }
}

/** 'check-mobile-ready': the checks, for the open project only */
export async function checkMobileReadyHandler(
  projectPath: unknown,
  options?: ReadyOptions
): Promise<MobileReadiness | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  try {
    return await checkMobileReady(project, options)
  } catch (error) {
    safeError('check-mobile-ready failed:', error)
    return { error: NOT_CHECKED }
  }
}
