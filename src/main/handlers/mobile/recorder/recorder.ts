// Records a test on a phone: shows its screen in the app, does there what the user does on the
// picture, and says each step. The renderer sends points and typed text only; which element is
// meant, and how a test finds it, is decided here.

import { randomUUID } from 'crypto'
import { homedir } from 'os'
import type { MobileCheck, MobileEvent, MobileOs, StartRecordingError } from '@shared/types/mobile'
import type {
  MobileAction,
  MobileActionResult,
  MobileHint
} from '../../../../shared/types/mobileScreen'
import { elementAt } from '../../../../shared/types/mobileScreen'
import { scrollQuery } from '../../../../shared/mobileLocators'
import type { AssertionMessage } from '../../../../shared/types/pendingAssertion'
import type { PickResult } from '../../../../shared/types/pick'
import { isStep, type ElementTarget, type Step } from '../../../../shared/types/step'
import { safeWarn } from '../../../utils/safeLog'
import { appState } from '../../appState'
import { isRunActive } from '../../run/runner'
import {
  activeDevice,
  capabilitiesPath,
  readDeviceSettings,
  readSettingsFile
} from '../deviceFiles'
import { cancelPrepare, ensureReady, type PrepareResult } from '../ensureReady'
import { setPhoneRecording } from './active'
import { passedOptions, recordingCapabilities } from './capabilities'
import { showCheckMenu } from './checkMenu'
import { findInTree, locate, nameOf } from './locate'
import { Phone } from './phone'
import { replayOnPhone, type ReplayResult } from './replay'
import { ancestors, type ScreenTree, type TreeNode } from './tree'
import { WebDriverError } from './webdriver'

/** What the next click is for, when it isn't a tap: an element for a step, or one to check */
export type PhonePick = 'repick' | 'repickCheck' | 'assert'

interface Recording {
  phone: Phone
  tree: ScreenTree
  revision: number
  /** One thing at a time, so nothing lands on a screen the user hasn't seen */
  busy: boolean
  field: { target: ElementTarget; secret: boolean } | null
  pick: PhonePick | null
  /** The swipes since the last other step, and the screen before them */
  swipes: string[]
  beforeSwipes: ScreenTree | null
  replay: AbortController | null
}

export type StartResult =
  | { success: true; os: MobileOs }
  | { success: false; checks: MobileCheck[] }
  | { success: false; error: StartRecordingError }

const MAX_TEXT = 10_000
// Quitting doesn't wait longer than this for the session's end
const QUIT_MS = 5000

let current: Recording | null = null
/** Changes with each start and stop: a start that finds another one was given up */
let generation = 0
let starting = false
/** The last session's end. A phone has one at a time, so the next one waits for it. */
let closing: Promise<void> = Promise.resolve()

const send = (channel: string, ...args: unknown[]): void => {
  const win = appState.mainWindow
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}
const sendEvent = (event: MobileEvent): void => send('mobile-event', event)
const sendStep = (step: Step): void => send('new-recorded-step', step)

function closePhone(phone: Phone, timeoutMs?: number): Promise<void> {
  const ended = phone.close(timeoutMs).catch((error) => {
    safeWarn('Ending the phone session failed:', messageOf(error))
  })
  closing = Promise.all([closing, ended]).then(() => undefined)
  return ended
}

/** Appium's messages can hold what is on the screen: only WebDriver's own word is kept */
const messageOf = (error: unknown): string =>
  error instanceof WebDriverError ? error.code : ((error as Error)?.name ?? 'unknown')

async function readScreen(recording: Recording): Promise<void> {
  const { phone } = recording
  const tree = await phone.settledTree()
  const image = await phone.picture()
  if (current !== recording) return
  recording.tree = tree
  recording.revision++
  recording.field = null
  sendEvent({
    type: 'screen',
    screen: {
      revision: recording.revision,
      os: tree.os,
      width: tree.width,
      height: tree.height,
      image,
      elements: tree.nodes.map(({ rect, visible, tappable, hasText }) => ({
        rect,
        visible,
        tappable,
        hasText
      }))
    }
  })
}

/** What the project's next run would use, as capabilities; null when it names no phone here */
async function sessionFor(
  project: string
): Promise<{ os: MobileOs; capabilities: Record<string, unknown> } | null> {
  if (process.env.TEST_ENV === 'browserstack') return null
  const settings = await readDeviceSettings(project)
  const device = settings && activeDevice(settings)
  if (!device) return null
  const text = (await readSettingsFile(capabilitiesPath(project))) ?? ''
  const block = settings.platform === 'cross_platform' ? device.os : 'top'
  const passed = passedOptions(text, block)
  return {
    os: device.os,
    capabilities: recordingCapabilities({ ...device, passed }, project, homedir())
  }
}

/**
 * Gets the phone ready and opens the app on it. `testOs` is the system the test's steps so far
 * are for; without any, every system fits.
 */
export async function startPhoneRecording(
  project: string,
  testOs?: MobileOs | null
): Promise<StartResult> {
  if (isRunActive()) return { success: false, error: 'running' }
  await stopPhoneRecording()
  const own = ++generation
  starting = true
  const givenUp = (): boolean => own !== generation
  setPhoneRecording(true)
  const failed = (error: StartRecordingError): StartResult => {
    if (!givenUp()) setPhoneRecording(false)
    return { success: false, error }
  }
  try {
    const session = await sessionFor(project)
    if (!session) return failed('noPhone')
    if (testOs !== undefined && testOs !== session.os) return failed('otherPlatform')
    if (givenUp()) return failed('cancelled')
    const ready: PrepareResult = await ensureReady(project)
    if (givenUp()) return failed('cancelled')
    if (!ready.ready) {
      setPhoneRecording(false)
      return 'checks' in ready
        ? { success: false, checks: ready.checks }
        : { success: false, error: ready.error }
    }
    sendEvent({ type: 'prepare', step: 'openingApp', device: '' })
    await closing
    if (givenUp()) return failed('cancelled')
    const phone = await Phone.open(session.os, session.capabilities)
    // Appium goes on opening a session that nobody waits for any more, so it is ended here
    if (givenUp()) {
      await closePhone(phone)
      return failed('cancelled')
    }
    const recording: Recording = {
      phone,
      tree: { os: session.os, width: 0, height: 0, nodes: [] },
      revision: 0,
      busy: false,
      field: null,
      pick: null,
      swipes: [],
      beforeSwipes: null,
      replay: null
    }
    current = recording
    await readScreen(recording)
    if (givenUp()) return failed('cancelled')
    return { success: true, os: session.os }
  } catch (error) {
    safeWarn('Starting a recording on a phone failed:', messageOf(error))
    if (givenUp()) return failed('cancelled')
    await stopPhoneRecording()
    return failed('sessionFailed')
  } finally {
    if (!givenUp()) starting = false
    sendEvent({ type: 'prepared' })
  }
}

/** Ends the recording, or the start of one. Resolves once the phone is free again. */
export async function stopPhoneRecording(timeoutMs?: number): Promise<void> {
  const recording = current
  if (starting) cancelPrepare()
  starting = false
  generation++
  current = null
  setPhoneRecording(false)
  if (!recording) return
  recording.replay?.abort()
  endPick(recording, { cancelled: true })
  sendEvent({ type: 'screen', screen: null })
  await closePhone(recording.phone, timeoutMs)
}

/** For quitting: true when something still has to be ended, which `done` then tells */
export function stopPhoneOnQuit(done: () => void): boolean {
  if (!current) return false
  const wait = new Promise<void>((resolve) => setTimeout(resolve, QUIT_MS))
  void Promise.race([stopPhoneRecording(QUIT_MS), wait]).finally(done)
  return true
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The renderer's action, checked; null when it isn't one */
export function actionFrom(value: unknown): MobileAction | null {
  if (typeof value !== 'object' || value === null) return null
  const { kind, x, y, fromX, fromY, toX, toY, text } = value as Record<string, unknown>
  switch (kind) {
    case 'tap':
      return isNumber(x) && isNumber(y) ? { kind, x, y } : null
    case 'swipe':
      return isNumber(fromX) && isNumber(fromY) && isNumber(toX) && isNumber(toY)
        ? { kind, fromX, fromY, toX, toY }
        : null
    case 'type':
      return typeof text === 'string' && text.length <= MAX_TEXT ? { kind, text } : null
    case 'clear':
    case 'tapField':
    case 'back':
    case 'refresh':
      return { kind }
    default:
      return null
  }
}

function endPick(recording: Recording, result?: PickResult): void {
  if (!recording.pick) return
  recording.pick = null
  if (result) send('recorder-picked', result)
}

/** Whether clicks choose an element instead of tapping it. False when nothing is recorded. */
export function setPhonePick(pick: PhonePick | null): boolean {
  if (!current) return false
  current.pick = pick
  current.field = null
  return true
}

/**
 * Swipes that only brought an element into view become one step to it: how far a swipe goes
 * depends on the phone's size.
 */
function foldSwipes(recording: Recording, target: ElementTarget): void {
  const { swipes, beforeSwipes } = recording
  recording.swipes = []
  recording.beforeSwipes = null
  if (swipes.length === 0 || !beforeSwipes || !target.locator) return
  // Its place says nothing about where it was before
  if (target.locator.by === 'xpath') return
  if (target.os === 'android' && !scrollQuery(target)) return
  if (findInTree(beforeSwipes, target.locator).some(({ visible }) => visible)) return
  const step: Step = { id: randomUUID(), kind: 'scrollTo', element: target }
  sendEvent({ type: 'scrolledTo', swipes, step })
}

function record(recording: Recording, step: Step): void {
  if ('element' in step && step.element && step.kind !== 'swipe') {
    foldSwipes(recording, step.element)
  } else {
    recording.swipes = []
    recording.beforeSwipes = null
  }
  sendStep(step)
}

const isInWebView = (node: TreeNode): boolean =>
  node.webView || [...ancestors(node)].some(({ webView }) => webView)

async function tap(recording: Recording, x: number, y: number): Promise<MobileActionResult> {
  const { phone, tree, pick } = recording
  const purpose = pick === 'assert' || pick === 'repickCheck' ? 'check' : 'tap'
  const node = elementAt(tree.nodes, x, y, purpose)
  if (!node) return { hint: purpose === 'check' ? 'noText' : 'nothingHere' }
  if (isInWebView(node)) return { hint: 'webView' }
  // Keys come and go with the phone's keyboard, and would be the letters of a password
  if (node.key && node.accessibilityId !== 'Return') return { hint: 'keyboard' }
  const located = await locate(tree, node, phone)
  if (!located) {
    await readScreen(recording)
    return { hint: 'changed' }
  }
  const { target, element } = located
  const { field, secret } = node
  if (pick === 'assert') {
    const text = secret ? '' : await phone.text(element)
    endPick(recording, { cancelled: true, reason: 'asserted' })
    showCheckMenu({ target, text, field, secret }, (message: AssertionMessage) => {
      if (current !== recording) return
      foldSwipes(recording, target)
      send('add-assertion-step', message)
    })
    return {}
  }
  if (pick) {
    endPick(recording, { element: target })
    return {}
  }
  if (field) {
    recording.field = { target, secret }
    return { field: { name: nameOf(node), secret } }
  }
  await phone.tap(element)
  record(recording, { id: randomUUID(), kind: 'click', element: target })
  await readScreen(recording)
  return {}
}

async function swipe(
  recording: Recording,
  { fromX, fromY, toX, toY }: Extract<MobileAction, { kind: 'swipe' }>
): Promise<MobileActionResult> {
  const { phone, tree } = recording
  const { os } = tree
  const [across, down] = [toX - fromX, toY - fromY]
  const vertical = Math.abs(down) >= Math.abs(across)
  const direction = vertical ? (down < 0 ? 'up' : 'down') : across < 0 ? 'left' : 'right'
  const under = elementAt(
    tree.nodes.filter(({ scrollable }) => scrollable),
    fromX,
    fromY,
    'tap'
  )
  if (under && isInWebView(under)) return { hint: 'webView' }
  // An Android swipe without an element starts at the screen's edge, which leaves the app
  if (!under && os === 'android') return { hint: 'notScrollable' }
  const located = under && (await locate(tree, under, phone))
  if (under && !located) {
    await readScreen(recording)
    return { hint: 'changed' }
  }
  await phone.swipe(direction, located?.element ?? null)
  const step: Step = {
    id: randomUUID(),
    kind: 'swipe',
    os,
    direction,
    ...(located && { element: located.target })
  }
  if (vertical) {
    recording.beforeSwipes ??= tree
    recording.swipes.push(step.id)
    sendStep(step)
  } else {
    record(recording, step)
  }
  await readScreen(recording)
  return {}
}

async function useField(
  recording: Recording,
  action: Extract<MobileAction, { kind: 'type' | 'clear' | 'tapField' }>
): Promise<MobileActionResult> {
  const { phone, field } = recording
  if (!field) return { hint: 'changed' }
  const { target: element, secret } = field
  const id = randomUUID()
  if (action.kind === 'tapField') {
    await phone.tap(await phone.find(element))
    record(recording, { id, kind: 'click', element })
  } else {
    const text = action.kind === 'type' ? action.text : ''
    await phone.clear(await phone.find(element))
    if (text !== '') await phone.type(await phone.find(element), text)
    // What was typed into a password field ends here
    record(
      recording,
      secret && text !== ''
        ? { id, kind: 'type', element, text: '', secret: true }
        : { id, kind: 'type', element, text }
    )
  }
  await readScreen(recording)
  return {}
}

function perform(recording: Recording, action: MobileAction): Promise<MobileActionResult> {
  switch (action.kind) {
    case 'tap':
      return tap(recording, action.x, action.y)
    case 'swipe':
      return swipe(recording, action)
    case 'type':
    case 'clear':
    case 'tapField':
      return useField(recording, action)
    case 'back':
      if (recording.tree.os !== 'android') return Promise.resolve({})
      return recording.phone.back().then(async () => {
        record(recording, { id: randomUUID(), kind: 'back' })
        await readScreen(recording)
        return {}
      })
    case 'refresh':
      return readScreen(recording).then(() => ({}))
  }
}

/** The session is gone, with the app or the phone; anything else may work the next time */
const isOver = (error: unknown): boolean =>
  !(error instanceof WebDriverError) || error.code === 'invalid session id'

/** 'mobile-recording-action': does it on the phone, says the step, and shows the new screen */
export async function actOnPhone(
  revision: unknown,
  requested: unknown
): Promise<MobileActionResult> {
  const recording = current
  const action = actionFrom(requested)
  if (!recording) return { hint: 'ended' }
  if (!action || recording.busy) return {}
  if (action.kind !== 'refresh' && revision !== recording.revision) return { hint: 'changed' }
  recording.busy = true
  try {
    const result = await perform(recording, action)
    return { ...result, revision: recording.revision }
  } catch (error) {
    if (current !== recording) return {}
    safeWarn('An action on the phone failed:', action.kind, messageOf(error))
    const hint: MobileHint = isOver(error) ? 'ended' : 'failed'
    if (hint === 'ended') await stopPhoneRecording()
    else await readScreen(recording).catch(() => undefined)
    return { hint, revision: recording.revision }
  } finally {
    recording.busy = false
  }
}

/** Runs the steps before the point where the recording goes on */
export async function replayStepsOnPhone(steps: unknown): Promise<ReplayResult> {
  const recording = current
  if (!recording || recording.busy) return { success: false, error: 'Not recording' }
  if (!Array.isArray(steps) || !steps.every(isStep)) return { success: false, error: 'No steps' }
  recording.busy = true
  recording.replay = new AbortController()
  try {
    const result = await replayOnPhone(recording.phone, steps, {
      timeoutMs: appState.recorderSettings.explicitWait * 1000,
      signal: recording.replay.signal,
      onProgress: (done, skipped) =>
        send('replay-progress', { current: done, total: steps.length, skipped })
    })
    if (current === recording) await readScreen(recording)
    return result
  } catch (error) {
    safeWarn('Running the steps on the phone failed:', messageOf(error))
    return { success: false, error: 'The phone did not answer' }
  } finally {
    recording.busy = false
    recording.replay = null
  }
}

export function cancelPhoneReplay(): void {
  current?.replay?.abort()
}
