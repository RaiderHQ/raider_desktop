// Gets everything ready for a phone: used before a run, and by the recorder.

import { app } from 'electron'
import type { MobileCheck, MobileEvent, PrepareError, PrepareStep } from '@shared/types/mobile'
import { appState } from '../appState'
import { startAppium } from './appiumServer'
import { inspectMobile } from './checkMobileReady'
import { serverFolder } from './folders'
import { isSettingUp } from './setupAppium'
import { startDevice } from './startDevice'

export type PrepareResult =
  | { ready: true }
  /** Something is missing that the user has to do first; nothing was started */
  | { ready: false; checks: MobileCheck[] }
  | { ready: false; error: PrepareError }

export interface PrepareOptions {
  /** Run anyway: starts what can be started, and lets nothing but a cancel stop the run */
  skip?: boolean
}

export interface PrepareDeps {
  inspect: typeof inspectMobile
  startAppium: typeof startAppium
  startDevice: typeof startDevice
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
  startDevice,
  isSettingUp,
  serverFolder: () => serverFolder(app.getPath('userData')),
  send: sendMobileEvent
}

async function prepare(
  project: string,
  skip: boolean,
  signal: AbortSignal,
  deps: PrepareDeps
): Promise<PrepareResult> {
  const step = (name: PrepareStep, device = ''): void =>
    deps.send({ type: 'prepare', step: name, device })
  const failed = (error: PrepareError): PrepareResult =>
    skip ? { ready: true } : { ready: false, error }

  // A setup replaces the Appium this would start
  if (deps.isSettingUp()) return failed('settingUp')
  step('checking')
  const { ready, checks, found } = await deps.inspect(project)
  signal.throwIfAborted()
  if (!ready && !skip) return { ready: false, checks }
  if (!found) return { ready: true }

  const { appiumAnswers, portTaken, node, install, hasDriver, device, tools } = found
  if (!appiumAnswers && !portTaken && node && install && hasDriver) {
    // The setup may have begun during the checks
    if (deps.isSettingUp()) return failed('settingUp')
    step('startingAppium')
    const folder = deps.serverFolder()
    if (!(await deps.startAppium({ tools, node, install, folder, signal }))) {
      return failed('appiumFailed')
    }
  }
  if (device) {
    const onStep = (name: PrepareStep): void => step(name, device.name)
    const outcome = await deps.startDevice(device, { tools, signal, onStep })
    if (outcome !== 'ready') return failed(outcome)
  }
  return { ready: true }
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
  { skip = false }: PrepareOptions = {},
  overrides: Partial<PrepareDeps> = {}
): Promise<PrepareResult> {
  const deps = { ...defaultDeps, ...overrides }
  const controller = new AbortController()
  active.add(controller)
  const work = queue.then(async (): Promise<PrepareResult> => {
    try {
      controller.signal.throwIfAborted()
      const result = await prepare(project, skip, controller.signal, deps)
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
