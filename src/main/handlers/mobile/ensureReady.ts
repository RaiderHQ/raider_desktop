// Gets everything ready for a phone: used before a run, and by the recorder.

import { app } from 'electron'
import type {
  IphoneProblem,
  MobileCheck,
  MobileEvent,
  MobileOs,
  PrepareError,
  PrepareStep
} from '@shared/types/mobile'
import { safeError } from '../../utils/safeLog'
import { appState } from '../appState'
import { startAppium, waitForOldServer } from './appiumServer'
import { inspectMobile } from './checkMobileReady'
import { namedDevice, otherAndroidsConnected, runSystems } from './exactDevice'
import { serverFolder } from './folders'
import { unprotectedIphone } from './iphone/named'
import { prepareIphone } from './iphone/prepareIphone'
import { chosenIphone } from './iphone/store'
import { isSettingUp } from './setupAppium'
import { startDevice } from './startDevice'
import { deviceTools, type DeviceTools } from './tools'

export type PrepareResult =
  /** `udid` is what Appium calls the chosen simulator or emulator */
  /** `iphone`: it is a real one */
  | { ready: true; udid?: string; iphone?: true }
  /** Something is missing that the user has to do first; nothing was started */
  | { ready: false; checks: MobileCheck[]; iphone?: true }
  /** `devices`: for otherPhone, the ids of the devices the tests could run on */
  | ({ ready: false; error: PrepareError; devices?: string[] } & Partial<IphoneProblem>)

export interface PrepareOptions {
  /**
   * Run anyway: starts what can be started, whatever is missing. A cancel still stops the run,
   * and so does a phone nobody chose that the tests could be on.
   */
  skip?: boolean
  /**
   * For a run, whose tests start their own session from the project's file: makes sure that it
   * can only be on the chosen device. A recording names the device itself.
   */
  forRun?: boolean
}

export interface PrepareDeps {
  inspect: typeof inspectMobile
  startAppium: typeof startAppium
  waitForOldServer: typeof waitForOldServer
  startDevice: typeof startDevice
  runSystems: typeof runSystems
  namedDevice: typeof namedDevice
  otherAndroidsConnected: typeof otherAndroidsConnected
  deviceTools: () => Promise<DeviceTools>
  isSettingUp: () => boolean
  chosenIphone: typeof chosenIphone
  prepareIphone: typeof prepareIphone
  /** A real iPhone that nobody chose in Raider, and the tests would still run on */
  unprotectedIphone: typeof unprotectedIphone
  serverFolder: () => string
  send: (event: MobileEvent) => void
}

export const sendMobileEvent = (event: MobileEvent): void => {
  const win = appState.mainWindow
  if (win && !win.isDestroyed()) win.webContents.send('mobile-event', event)
}

const defaultDeps: PrepareDeps = {
  inspect: inspectMobile,
  startAppium,
  waitForOldServer,
  startDevice,
  runSystems,
  namedDevice,
  otherAndroidsConnected,
  deviceTools,
  isSettingUp,
  chosenIphone,
  prepareIphone,
  unprotectedIphone,
  serverFolder: () => serverFolder(app.getPath('userData')),
  send: sendMobileEvent
}

/** `work`, or an AbortError as soon as `signal` says so; the work itself then ends unseen */
function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = (): void => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/**
 * Stops a run whose tests Appium could start on another Android device than `chosen`. Not even
 * Run anyway goes on: the tests would open and change an app on somebody's phone. A phone that is
 * plugged in after this isn't seen, up to the moment the tests start.
 */
async function stopForOthers(
  tools: DeviceTools,
  chosen: string | undefined,
  signal: AbortSignal,
  deps: PrepareDeps
): Promise<PrepareResult | null> {
  const devices = await deps.otherAndroidsConnected(tools, chosen, signal)
  if (!devices) return { ready: false, error: 'unknownPhones' }
  return devices.length > 0 ? { ready: false, error: 'otherPhone', devices } : null
}

/** Not even Run anyway goes on: it could cost someone their app's data, and nobody was told */
async function stopForIphone(
  project: string,
  os: MobileOs,
  tools: DeviceTools,
  deps: PrepareDeps
): Promise<PrepareResult | null> {
  const unprotected = await deps.unprotectedIphone(project, os, tools)
  if (!unprotected) return null
  const { reason, phone } = unprotected
  return { ready: false, error: 'iphone', reason, iphone: { ...(phone && { phone }) } }
}

/** Run anyway when it isn't known which device was chosen, or not even which system */
async function runUnprepared(
  project: string,
  signal: AbortSignal,
  deps: PrepareDeps
): Promise<PrepareResult> {
  for (const os of await deps.runSystems(project)) {
    const named = await deps.namedDevice(project, os)
    if (named === 'anyPhone') return { ready: false, error: 'anyPhone' }
    const unprotected = await stopForIphone(project, os, await deps.deviceTools(), deps)
    if (unprotected) return unprotected
    if (os === 'ios' || named === 'exact') continue
    const stopped = await stopForOthers(await deps.deviceTools(), undefined, signal, deps)
    if (stopped) return stopped
  }
  return { ready: true }
}

async function prepare(
  project: string,
  { skip = false, forRun = false }: PrepareOptions,
  signal: AbortSignal,
  deps: PrepareDeps
): Promise<PrepareResult> {
  const step = (name: PrepareStep, device = ''): void =>
    deps.send({ type: 'prepare', step: name, device })

  // A setup replaces the Appium this would start, so not even Run anyway goes on
  const settingUp: PrepareResult = { ready: false, error: 'settingUp' }
  if (deps.isSettingUp()) return settingUp
  step('checking')
  await deps.waitForOldServer(deps.serverFolder(), signal)
  const readiness = await orAborted(deps.inspect(project), signal)
  const { ready, checks, found } = readiness
  const iphone = found?.iphone
  if (iphone && !forRun) return { ready: false, error: 'iphoneRecording' }
  // Run anyway doesn't count here: on someone's own phone it could cost them their app's data
  if (!ready && readiness.iphone) return { ready: false, checks, iphone: true }
  if (!ready && !skip) return { ready: false, checks }
  // Ready without findings: nothing on this computer is used, or the project has no settings file
  if (!found) return ready || !forRun ? { ready: true } : runUnprepared(project, signal, deps)

  const { os, appiumAnswers, portTaken, node, install, hasDriver, device, tools } = found
  if (iphone) {
    // Everything is there, so only an Appium that somebody else started can be in place of ours
    if (appiumAnswers || !found.team || !node || !install) {
      const detail = { phone: device?.name ?? iphone.name }
      return { ready: false, error: 'iphone', reason: 'otherAppium', iphone: detail }
    }
    return deps.prepareIphone(
      { ...found, iphone, team: found.team },
      {
        signal,
        step,
        startAppium: async (defaults) =>
          !deps.isSettingUp() &&
          deps.startAppium({ tools, node, install, folder: deps.serverFolder(), signal, defaults })
      }
    )
  }
  const named = forRun ? await deps.namedDevice(project, os) : 'exact'
  // The project's own setting comes before anything given to Appium, so it can't be put right here
  if (named === 'anyPhone') return { ready: false, error: 'anyPhone' }
  const unprotected = forRun && (await stopForIphone(project, os, tools, deps))
  if (unprotected) return unprotected
  // The device first: only then is it known what Appium calls it
  let udid: string | undefined
  if (device) {
    const onStep = (name: PrepareStep): void => step(name, device.name)
    const outcome = await deps.startDevice(device, {
      tools,
      signal,
      onStep,
      onReady: (id) => (udid = id)
    })
    if (outcome !== 'ready' && !skip) return { ready: false, error: outcome }
  }
  const startsAppium = !appiumAnswers && !portTaken && node && install && hasDriver
  // Without an id an iPhone's tests only ever get a simulator
  const open = os === 'android' && (named === 'none' || named === 'blank')
  const onlyDevice = open && named === 'none' && startsAppium ? udid : undefined
  const stopped = open && !onlyDevice && (await stopForOthers(tools, udid, signal, deps))
  if (stopped) return stopped
  if (startsAppium) {
    // The setup may have begun during the checks
    if (deps.isSettingUp()) return settingUp
    step('startingAppium')
    const folder = deps.serverFolder()
    const started = await deps.startAppium({ tools, node, install, folder, signal, onlyDevice })
    if (!started && !skip) return { ready: false, error: 'appiumFailed' }
    // The tests can still find an Appium there, and that one wasn't told which device
    const unpinned = !started && open && (await stopForOthers(tools, udid, signal, deps))
    if (unpinned) return unpinned
  }
  return { ready: true, udid }
}

let queue: Promise<unknown> = Promise.resolve()
const active = new Set<AbortController>()

/**
 * Checks what the project's tests need, then starts Appium and the chosen device when they
 * aren't running. One at a time, so two callers never start two servers: the second finds the
 * first one's. Progress goes out as 'mobile-event'; throws only when the checks themselves fail,
 * which Run anyway goes on after.
 */
export function ensureReady(
  project: string,
  options: PrepareOptions = {},
  overrides: Partial<PrepareDeps> = {}
): Promise<PrepareResult> {
  const deps = { ...defaultDeps, ...overrides }
  const controller = new AbortController()
  active.add(controller)
  const work = queue.then(async (): Promise<PrepareResult> => {
    try {
      controller.signal.throwIfAborted()
      const result = await prepare(project, options, controller.signal, deps).catch(
        async (error) => {
          if (controller.signal.aborted || !options.skip || !options.forRun) throw error
          // Not known, or a real iPhone: nothing may run on it unprepared
          if (await deps.chosenIphone(project)) throw error
          safeError('Getting the phone ready failed:', error)
          return runUnprepared(project, controller.signal, deps)
        }
      )
      controller.signal.throwIfAborted()
      return result
    } catch (error) {
      if (controller.signal.aborted) return { ready: false, error: 'cancelled' }
      throw error
    } finally {
      active.delete(controller)
      deps.send({ type: 'prepared' })
    }
  })
  queue = work.catch(() => undefined)
  return work
}

/**
 * What a run looks at before it starts anything for the phone. To the user it is the first step,
 * and Cancel ends it like the others: null then, whatever `work` still answers.
 */
export async function checkFirst<T>(
  work: () => Promise<T>,
  send: PrepareDeps['send'] = sendMobileEvent
): Promise<T | null> {
  const controller = new AbortController()
  active.add(controller)
  send({ type: 'prepare', step: 'checking', device: '' })
  try {
    return await orAborted(work(), controller.signal)
  } catch (error) {
    if (controller.signal.aborted) return null
    throw error
  } finally {
    active.delete(controller)
    send({ type: 'prepared' })
  }
}

/** 'cancel-mobile-prepare': stops waiting. A device that is starting stays on. */
export function cancelPrepare(): void {
  for (const controller of active) controller.abort()
}
