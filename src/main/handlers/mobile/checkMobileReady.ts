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
import type { IphoneChoice, IphoneTeam } from '@shared/types/iphone'
import { safeError } from '../../utils/safeLog'
import { queueConfigWrite } from '../config/projectSettings'
import { activeProject } from '../project/activeProject'
import { ownsAppium } from './appiumServer'
import { appiumStatus, type PortState } from './appiumStatus'
import { activeDevice, capabilitiesPath, readDeviceSettings, readSettingsFile } from './deviceFiles'
import { listDevices, matchDevice } from './devices'
import { namesOtherDevice } from './exactDevice'
import { appiumFolder } from './folders'
import { readIosApp } from './iphone/appFile'
import { listIphones } from './iphone/phones'
import { chosenIphone } from './iphone/store'
import { listTeams } from './iphone/teams'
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
  /** The real iPhone chosen for this project; the device above is then that one, if it's there */
  iphone?: IphoneChoice
  iphoneProblem?: 'notPaired' | 'developerModeOff'
  /** The team that signs for it; null when it isn't clear which */
  team?: string | null
  teams?: IphoneTeam[]
}

type Problem<Id extends MobileCheckId> = MobileProblems[Id] | null

interface Check<Id extends MobileCheckId> {
  id: Id
  only?: MobileOs
  detail?: (found: MobileFindings) => string
  problem: (found: MobileFindings) => Problem<Id> | Promise<Problem<Id>>
}

// None of these has to stop a run: a project's own code can use an Appium on another computer,
// which has its own tools, phones and app files, and a real phone is in no list. So Run anyway
// is always offered.

const appium: Check<'appium'> = {
  id: 'appium',
  problem: ({ appiumAnswers, portTaken, node, install }) => {
    if (appiumAnswers) return null
    if (portTaken) return 'portTaken'
    if (!node) return 'noNode'
    return install ? null : 'notInstalled'
  }
}

const driver: Check<'driver'> = {
  id: 'driver',
  problem: ({ appiumAnswers, hasDriver }) => (appiumAnswers || hasDriver ? null : 'notInstalled')
}

const xcode: Check<'xcode'> = {
  id: 'xcode',
  only: 'ios',
  problem: ({ tools }) => xcodeProblem(tools)
}

const androidTools: Check<'androidTools'> = {
  id: 'androidTools',
  only: 'android',
  problem: async ({ tools }) => ((await findAndroidSdk(tools))?.adb ? null : 'missing')
}

const java: Check<'java'> = {
  id: 'java',
  only: 'android',
  problem: async ({ tools }) => ((await findJavaHome(tools)) ? null : 'missing')
}

const device: Check<'device'> = {
  id: 'device',
  detail: ({ iphone, fields: { deviceName, platformVersion } }) => {
    if (iphone) return iphone.name
    return deviceName && platformVersion ? `${deviceName} (${platformVersion})` : deviceName
  },
  problem: (found) => {
    if (found.iphone) return found.device ? (found.iphoneProblem ?? null) : 'notConnected'
    if (found.fields.deviceName === '') return 'notChosen'
    if (found.device) return null
    return found.devices.length === 0 ? 'noneFound' : 'notFound'
  }
}

const signing: Check<'signing'> = {
  id: 'signing',
  only: 'ios',
  problem: ({ teams = [], team }) => {
    if (team) return null
    return teams.length === 0 ? 'noCertificate' : 'chooseTeam'
  }
}

const appFile: Check<'app'> = {
  id: 'app',
  detail: ({ fields }) => fields.app,
  problem: async ({ project, fields, tools, iphone }) => {
    // Tests can start an app that is on the phone already, by its id
    if (fields.app === '') return 'notChosen'
    // An iOS .app is a folder, so any kind of entry counts. Ruby expands ~/ too.
    const path = fields.app.replace(/^~(?=\/)/, tools.home)
    const found = await stat(resolve(project, path)).catch(() => null)
    if (!found) return 'missing'
    if (!iphone) return null
    const app = await readIosApp(tools, resolve(project, path))
    if (!app) return 'unreadable'
    return app.forIphone ? null : 'forSimulator'
  }
}

// In the order they are shown
const CHECKS = [appium, driver, xcode, androidTools, java, device, signing, appFile] as const

async function runCheck<Id extends MobileCheckId>(
  { id, detail, problem }: Check<Id>,
  found: MobileFindings
): Promise<MobileCheck> {
  const wrong = await problem(found)
  const base = { id, detail: detail?.(found) ?? '' }
  // The id and its problem come from one Check, which TypeScript can't follow through a union
  return (wrong ? { ...base, ok: false, problem: wrong } : { ...base, ok: true }) as MobileCheck
}

/**
 * Whether the project's tests can run now, check by check, with what was found. Starts nothing.
 * A run on BrowserStack uses nothing on this computer, and neither does a project without a
 * settings file, as far as can be told: both are ready, with no checks and no findings.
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
  const [settings, caps] = await queueConfigWrite(project, async () => [
    await readDeviceSettings(project),
    await readSettingsFile(capabilitiesPath(project))
  ])
  const active = settings && activeDevice(settings)
  // Not even Run anyway may use a chosen iPhone when it isn't known what the tests do on it
  const chosenPhone = active?.os === 'android' ? null : await chosenIphone(project)
  if (caps === null && !chosenPhone) return nothing
  if (caps === null || !active) {
    const check: MobileCheck = { id: 'device', ok: false, detail: '', problem: 'noPlatform' }
    const iphone = chosenPhone && { iphone: true as const }
    return { ready: false, checks: [check], ...iphone, found: null }
  }
  const { os, fields } = active
  const tools = await deviceTools(overrides)
  const iphone = chosenPhone
  const [port, node, appiumFound, devices, phones, teams] = await Promise.all([
    portState(),
    findNode(tools),
    findAppium(tools, ownFolder, os),
    iphone ? [] : listDevices(os, tools),
    iphone ? listIphones(tools) : [],
    iphone ? listTeams(tools) : []
  ])
  // The app's own server is judged by what it was installed with, like one not started yet
  const own = ownServer()
  const phone = iphone && phones.find(({ udid }) => udid === iphone.udid)
  const real = phone && { os, id: phone.udid, name: phone.name, version: phone.version }
  const chosen = iphone ? (real ?? null) : matchDevice(devices, fields)
  const team = teams.length === 1 ? teams[0].id : teams.find(({ id }) => id === iphone?.team)?.id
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
    device: chosen,
    tools,
    ...(iphone && { iphone, iphoneProblem: phone?.problem, team: team ?? null, teams })
  }
  const checks = await Promise.all(
    CHECKS.filter(
      ({ id, only }) => (only === undefined || only === os) && (id !== 'signing' || iphone)
    ).map((check) => runCheck(check as Check<MobileCheckId>, found))
  )
  const otherDevice = !iphone && namesOtherDevice(caps, os, chosen, devices)
  return {
    ready: checks.every(({ ok }) => ok),
    checks,
    ...(otherDevice && { otherDevice }),
    ...(iphone && { iphone: true as const }),
    found
  }
}

export async function checkMobileReady(
  project: string,
  options?: ReadyOptions
): Promise<MobileReadiness> {
  const { ready, checks, otherDevice, iphone } = await inspectMobile(project, options)
  return { ready, checks, ...(otherDevice && { otherDevice }), ...(iphone && { iphone }) }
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
