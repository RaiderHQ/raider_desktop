// Gets everything ready for a phone: used before a run, and by the recorder.

import { app } from 'electron'
import type { MobileCheck, MobileEvent, PrepareError, PrepareStep } from '@shared/types/mobile'
import { appState } from '../appState'
import { startAppium, waitForOldServer } from './appiumServer'
import { inspectMobile } from './checkMobileReady'
import { namedDevice, otherAndroidsConnected } from './exactDevice'
import { serverFolder } from './folders'
import { isSettingUp } from './setupAppium'
import { startDevice } from './startDevice'

export type PrepareResult =
  /** `udid` is what Appium calls the chosen simulator or emulator */
  | { ready: true; udid?: string }
  /** Something is missing that the user has to do first; nothing was started */
  | { ready: false; checks: MobileCheck[] }
  /** `devices`: for otherPhone, the ids of the devices the tests could run on */
  | { ready: false; error: PrepareError; devices?: string[] }

export interface PrepareOptions {
  /** Run anyway: starts what can be started, and lets nothing but a cancel stop the run */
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
  namedDevice: typeof namedDevice
  otherAndroidsConnected: typeof otherAndroidsConnected
  isSettingUp: () => boolean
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
  namedDevice,
  otherAndroidsConnected,
  isSettingUp,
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
  const { ready, checks, found } = await orAborted(deps.inspect(project), signal)
  if (!ready && !skip) return { ready: false, checks }
  if (!found) return { ready: true }

  const { os, appiumAnswers, portTaken, node, install, hasDriver, device, tools } = found
  const named = forRun ? await deps.namedDevice(project, os) : 'exact'
  // The project's own setting comes before anything given to Appium, so it can't be put right here
  if (named === 'anyPhone' && device) return { ready: false, error: 'anyPhone' }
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
  // Not even with Run anyway: the tests would open and change an app on somebody's phone
  const devices = open && !onlyDevice ? await deps.otherAndroidsConnected(tools, udid, signal) : []
  if (devices.length > 0) return { ready: false, error: 'otherPhone', devices }
  if (startsAppium) {
    // The setup may have begun during the checks
    if (deps.isSettingUp()) return settingUp
    step('startingAppium')
    const folder = deps.serverFolder()
    const started = await deps.startAppium({ tools, node, install, folder, signal, onlyDevice })
    if (!started && !skip) return { ready: false, error: 'appiumFailed' }
  }
  return { ready: true, udid }
}

let queue: Promise<unknown> = Promise.resolve()
const active = new Set<AbortController>()

/**
 * Checks what the project's tests need, then starts Appium and the chosen device when they
 * aren't running. One at a time, so two callers never start two servers: the second finds the
 * first one's. Progress goes out as 'mobile-event'; throws only when the checks themselves fail.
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
      const result = await prepare(project, options, controller.signal, deps)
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

/** 'cancel-mobile-prepare': stops waiting. A device that is starting stays on. */
export function cancelPrepare(): void {
  for (const controller of active) controller.abort()
}
