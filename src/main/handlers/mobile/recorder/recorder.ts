// Records a test on a phone: shows its screen in the app, does there what the user does on the
// picture, and says each step. The renderer sends points and typed text only; which element is
// meant, and how a test finds it, is decided here.

import { randomUUID } from 'crypto'
import { homedir } from 'os'
import type { MobileCheck, MobileEvent, MobileOs, StartRecordingError } from '@shared/types/mobile'
import type {
  MobileAction,
  MobileActionResult,
  MobileHint,
  PhoneRecorded,
  UsePurpose
} from '../../../../shared/types/mobileScreen'
import { elementAt } from '../../../../shared/types/mobileScreen'
import {
  canUse,
  saysTheSame,
  type InspectAnswer,
  type InspectWhich,
  type ProofAnswer,
  type RawAttribute,
  type TreeRow
} from '../../../../shared/types/inspect'
import { containerQuery, scrollQuery } from '../../../../shared/mobileLocators'
import { isSecretStep } from '../../../../shared/secretSteps'
import { KnownSecrets } from '../../../../shared/fieldSecrecy'
import type { FieldNames } from '../../../../shared/sameField'
import { foundText } from '../../../../shared/foundText'
import type { AssertionMessage } from '../../../../shared/types/pendingAssertion'
import type { PickPurpose, PickResult } from '../../../../shared/types/pick'
import { isStep, type ElementTarget, type Step } from '../../../../shared/types/step'
import { safeWarn } from '../../../utils/safeLog'
import { appState } from '../../appState'
import { isRunActive } from '../../run/runner'
import { ownsAppium } from '../appiumServer'
import {
  activeDevice,
  capabilitiesPath,
  readDeviceSettings,
  readSettingsFile
} from '../deviceFiles'
import { cancelPrepare, ensureReady, type PrepareResult } from '../ensureReady'
import { rubyToFind } from '../../../codegen/steps'
import { setPhoneRecording } from './active'
import { passedOptions, recordingCapabilities } from './capabilities'
import { showCheckMenu, type CheckedElement } from './checkMenu'
import { deviceRuns } from '../deviceRuns'
import {
  describeElement,
  elementAround,
  elementsAt,
  findsOnPhone,
  isBehindKeyboard,
  rawAttributes,
  search,
  searchTexts,
  treeRows
} from './inspect'
import {
  allFieldSigns,
  fieldSigns,
  findAgain,
  findInTree,
  isNamedForPassword,
  locate,
  nameOf,
  prove,
  signsOnScreen,
  type Candidate
} from './locate'
import { Phone } from './phone'
import { replayOnPhone, type ReplayResult } from './replay'
import { contentShown, secrecyOf, seenFields, type Secrecy, type SeenField } from './secrecy'
import {
  controlOf,
  isInWebView,
  keyboardParts,
  isOnKeyboard,
  isOnMessage,
  partOfCard,
  tapsAnother,
  type ScreenTree,
  type TreeNode
} from './tree'
import { isOver, WebDriverError } from './webdriver'

/** What the next click is for, when it isn't a tap: an element for a step, or one to check */
export type PhonePick = PickPurpose

interface Swiped {
  id: string
  list: ElementTarget | null
  /** Android's scroll command takes this list when it isn't told which */
  isFirstList: boolean
  closesKeyboard: boolean
}

/** The element that Inspect shows. It belongs to one screen. */
interface Selected {
  revision: number
  node: TreeNode
  /** What the window calls an option by its number */
  candidates: Candidate[]
  /** Ends asking the phone about them */
  asking: AbortController
}

interface MessageButton {
  target: ElementTarget
  isIn: (tree: ScreenTree) => boolean
}

interface Recording {
  phone: Phone
  /** What Appium calls the simulator or emulator, when it is known */
  udid?: string
  tree: ScreenTree
  revision: number
  /** One thing at a time, so nothing lands on a screen the user hasn't seen */
  busy: boolean
  field: { target: ElementTarget; secret: boolean; signs: FieldNames[] } | null
  known: KnownSecrets
  /** The last field that was used is one for a password, so an open keyboard is for that */
  typesSecret: boolean
  pick: PhonePick | null
  /** False when only the picture could be read: the tree is empty then */
  readable: boolean
  /** The picture is from before the phone was turned */
  turned: boolean
  /** The swipes since the last other step, and the screen before them */
  swipes: Swiped[]
  beforeSwipes: ScreenTree | null
  /** A keyboard was closed for a swipe that isn't recorded yet: the next one has to say so */
  closedKeyboard: boolean
  /** What was tapped on a message of the app, when nothing was recorded after it */
  messageButton: MessageButton | null
  /** What the running action has recorded, or the last one did */
  action: { said: PhoneRecorded[]; recorded: Promise<void>; end: () => void } | null
  replay: AbortController | null
  selected: Selected | null
  /** What may be shown of this screen, once Inspect asks; made again when more is known */
  secrecy: { of: Secrecy; revision: number; size: number; searched?: string[] } | null
  /** The password fields on the screens so far, for Inspect */
  hidden: Map<string, SeenField>
}

export type StartResult =
  | { success: true; os: MobileOs }
  | { success: false; checks: MobileCheck[] }
  | { success: false; error: StartRecordingError }

const MAX_TEXT = 10_000
// Quitting doesn't wait longer than this for the session's end
const QUIT_MS = 5000
// Nor than this for an app that is just being opened by an Appium that isn't this app's own
const QUIT_OPENING_MS = 40_000

let current: Recording | null = null
/** Changes with each start and stop: a start that finds another one was given up */
let generation = 0
let starting = false
/** The last session's end. A phone has one at a time, so the next one waits for it. */
let closing: Promise<void> = Promise.resolve()
/** A session that Appium is making, until it is there and, when nobody wants it, ended again */
let opening: Promise<void> | null = null

const send = (channel: string, ...args: unknown[]): void => {
  const win = appState.mainWindow
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}
const sendEvent = (event: MobileEvent): void => send('mobile-event', event)

/** Says what was recorded. The step itself comes last, after what it changes. */
function say(recording: Recording, event: PhoneRecorded): void {
  recording.action?.said.push(event)
  if (event.type === 'scrolledTo') return sendEvent(event)
  recording.messageButton = null
  send('new-recorded-step', event.step)
  recording.action?.end()
}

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

/** What one shows is a password from then on, wherever else it is said */
function rememberPasswords({ tree, known }: Recording): void {
  const signs = allFieldSigns(tree)
  for (const node of tree.nodes) {
    if (node.secret) known.addField([fieldSigns(tree, node)])
    else if (isNamedForPassword(node) || known.isField([signs.get(node) ?? {}]))
      known.addField([signs.get(node) ?? {}], contentShown(node))
  }
}

async function readScreen(recording: Recording): Promise<void> {
  const { phone } = recording
  const { tree: read, picture, problem, turned = false } = await phone.screen()
  if (problem) safeWarn("Reading the phone's screen failed:", messageOf(problem))
  const { image, width, height } = picture
  if (current !== recording) return
  const tree = read ?? { os: phone.os, width, height, nodes: [] }
  recording.tree = tree
  recording.readable = read !== null
  recording.turned = turned
  recording.revision++
  recording.field = null
  rememberPasswords(recording)
  for (const field of seenFields(tree)) recording.hidden.set(JSON.stringify(field), field)
  const keys = new Set(keyboardParts(tree))
  sendEvent({
    type: 'screen',
    screen: {
      revision: recording.revision,
      os: tree.os,
      width: tree.width,
      height: tree.height,
      image,
      elements: tree.nodes.map((node) => {
        const { rect, visible, tappable, hasText } = node
        return {
          rect,
          visible,
          tappable,
          hasText,
          ...(keys.has(node) && { keyboard: true })
        }
      })
    }
  })
}

/** What the project's next run would use, as capabilities */
async function sessionFor(
  project: string
): Promise<
  | { os: MobileOs; capabilities: (udid?: string) => Record<string, unknown> }
  | { error: 'noPhone' | 'noPlatform' }
> {
  if (process.env.TEST_ENV === 'browserstack') return { error: 'noPhone' }
  const settings = await readDeviceSettings(project)
  if (!settings) return { error: 'noPhone' }
  const device = activeDevice(settings)
  if (!device) return { error: 'noPlatform' }
  const text = (await readSettingsFile(capabilitiesPath(project))) ?? ''
  const block = settings.platform === 'cross_platform' ? device.os : 'top'
  const passed = passedOptions(text, block)
  return {
    os: device.os,
    capabilities: (udid) => recordingCapabilities({ ...device, passed, udid }, project, homedir())
  }
}

/**
 * Asks Appium for a session, after the last one ended. Null when it was given up meanwhile:
 * Appium goes on opening it, so it is ended as soon as it is there, and the next one waits.
 */
async function openPhone(
  { os, capabilities }: { os: MobileOs; capabilities: Record<string, unknown> },
  givenUp: () => boolean
): Promise<Phone | null> {
  await closing
  if (givenUp()) return null
  const opened = Phone.open(os, capabilities).then(async (phone) => {
    if (!givenUp()) return phone
    await closePhone(phone)
    return null
  })
  const over = opened.then(
    () => undefined,
    () => undefined
  )
  opening = over
  closing = over
  void over.then(() => {
    if (opening === over) opening = null
  })
  return opened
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
  // A run may have started while the last session ended
  if (isRunActive()) return { success: false, error: 'running' }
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
    if ('error' in session) return failed(session.error)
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
    const phone = await openPhone(
      { os: session.os, capabilities: session.capabilities(ready.udid) },
      givenUp
    )
    if (!phone) return failed('cancelled')
    const recording: Recording = {
      phone,
      udid: ready.udid,
      tree: { os: session.os, width: 0, height: 0, nodes: [] },
      revision: 0,
      busy: false,
      field: null,
      known: new KnownSecrets(),
      typesSecret: false,
      pick: null,
      readable: true,
      turned: false,
      swipes: [],
      beforeSwipes: null,
      closedKeyboard: false,
      messageButton: null,
      action: null,
      replay: null,
      selected: null,
      secrecy: null,
      hidden: new Map()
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
    if (!givenUp()) {
      starting = false
      sendEvent({ type: 'prepared' })
    }
  }
}

/** Ends the recording, or the start of one. Resolves once the phone is free again. */
export async function stopPhoneRecording(timeoutMs?: number): Promise<void> {
  const recording = current
  if (starting) {
    cancelPrepare()
    // The start itself says nothing any more: another one may be going on by then
    sendEvent({ type: 'prepared' })
  }
  starting = false
  generation++
  current = null
  setPhoneRecording(false)
  if (!recording) return
  recording.replay?.abort()
  recording.selected?.asking.abort()
  endPick(recording, { cancelled: true })
  sendEvent({ type: 'screen', screen: null })
  await closePhone(recording.phone, timeoutMs)
}

/** For quitting: true when something still has to be ended, which `done` then tells */
export function stopPhoneOnQuit(done: () => void): boolean {
  // Its own Appium ends every session when it stops, right after this
  const pending = ownsAppium() ? null : opening
  if (!current && !pending) return false
  const wait = new Promise<void>((resolve) =>
    setTimeout(resolve, pending ? QUIT_OPENING_MS : QUIT_MS)
  )
  const ended = Promise.all([stopPhoneRecording(QUIT_MS), pending])
  void Promise.race([ended, wait]).finally(() => {
    opening = null
    done()
  })
  return true
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The number of something in a list */
const isNumberOf = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const isUsePurpose = (value: unknown): value is UsePurpose =>
  value === 'tap' || value === 'check' || value === 'repick' || value === 'copy'

/** The renderer's action, checked; null when it isn't one */
export function actionFrom(value: unknown): MobileAction | null {
  if (typeof value !== 'object' || value === null) return null
  const { kind, x, y, fromX, fromY, toX, toY, text, element, option, purpose } = value as Record<
    string,
    unknown
  >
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
    case 'use':
      return isNumberOf(element) && isNumberOf(option) && isUsePurpose(purpose)
        ? { kind, element, option, purpose }
        : null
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
  select(current, null)
  return true
}

/**
 * How a test scrolls to the element that these swipes brought into view; null when only the
 * same swipes get there.
 */
function scrollStep(
  target: ElementTarget,
  swipes: Swiped[],
  before: ScreenTree
): Extract<Step, { kind: 'scrollTo' }> | null {
  // Its place says nothing about where it was before
  if (!target.locator || target.locator.by === 'xpath') return null
  const found = findInTree(before, target.locator)
  if (found.some(({ visible }) => visible)) return null
  const closesKeyboard = swipes.some((swipe) => swipe.closesKeyboard)
  const step = {
    id: randomUUID(),
    kind: 'scrollTo',
    element: target,
    ...(closesKeyboard && { closesKeyboard })
  } as const
  // iOS scrolls to an element it can find already, and many lists make their rows only when needed
  if (target.os === 'ios') {
    // It fails to with a keyboard on the screen, where swipes still work
    return found.length > 0 && !before.nodes.some(({ key }) => key) ? step : null
  }
  // Android looks for it while it scrolls, in one list
  if (!scrollQuery(target)) return null
  const [{ list, isFirstList }] = swipes
  if (!list || swipes.some((swipe) => swipe.list?.value !== list.value)) return null
  if (containerQuery(list)) return { ...step, container: list }
  return isFirstList ? step : null
}

/**
 * Swipes that only brought an element into view become one step to it: how far a swipe goes
 * depends on the phone's size.
 */
function foldSwipes(recording: Recording, target: ElementTarget): void {
  const { swipes, beforeSwipes } = recording
  recording.swipes = []
  recording.beforeSwipes = null
  if (swipes.length === 0 || !beforeSwipes) return
  const step = scrollStep(target, swipes, beforeSwipes)
  if (step) say(recording, { type: 'scrolledTo', swipes: swipes.map(({ id }) => id), step })
}

function record(recording: Recording, step: Step): void {
  if ('element' in step && step.element && step.kind !== 'swipe') {
    foldSwipes(recording, step.element)
  } else {
    recording.swipes = []
    recording.beforeSwipes = null
  }
  say(recording, { type: 'step', step })
}

// The key that sends what was typed, by the words iOS has for it. The others only help typing
const SUBMIT_KEYS = [
  'return',
  'go',
  'google',
  'join',
  'next',
  'route',
  'search',
  'send',
  'yahoo',
  'done',
  'emergency call',
  'continue'
]
const isTypingKey = ({ key, tag, accessibilityId }: TreeNode): boolean =>
  !(key && tag.endsWith('Button') && SUBMIT_KEYS.includes(accessibilityId.trim().toLowerCase()))

/** Whether a keyboard is open that the picture doesn't show: only its tree has it */
const hidesKeyboard = ({ tree, typesSecret }: Recording): boolean =>
  tree.os === 'ios' &&
  typesSecret &&
  tree.nodes.some(({ secret, visible }) => secret && visible) &&
  tree.nodes.some(({ keyboard, visible }) => keyboard && visible)

/** A number pad has no key that closes it, so none is named then */
const hasReturn = ({ tree }: Recording): boolean =>
  tree.nodes.some((node) => node.visible && !isTypingKey(node))
const hiddenHint = (recording: Recording): MobileHint =>
  hasReturn(recording) ? 'keyboardHidden' : 'keyboardHiddenNoReturn'

const pickHint = (recording: Recording): MobileHint =>
  hidesKeyboard(recording) ? 'keyboardPickHidden' : 'keyboardPick'
const overHint = (recording: Recording): MobileHint =>
  hidesKeyboard(recording)
    ? hasReturn(recording)
      ? 'keyboardOverHidden'
      : 'keyboardOverHiddenNoReturn'
    : hasReturn(recording)
      ? 'keyboardOver'
      : 'keyboardOverNoReturn'

/** The element when it is on a message, and the tree can tell later whether it is gone */
function messageButtonIn(tree: ScreenTree, target: ElementTarget): MessageButton | null {
  const { locator } = target
  // Nothing for a place in the tree: that isn't found this way
  const find = (now: ScreenTree): TreeNode[] => (locator ? findInTree(now, locator) : [])
  const [node] = find(tree)
  return node && isOnMessage(tree, node) ? { target, isIn: (now) => find(now).length > 0 } : null
}

async function tap(recording: Recording, x: number, y: number): Promise<MobileActionResult> {
  const { phone, tree, pick } = recording
  const purpose = pick && pick !== 'repick' ? 'check' : 'tap'
  const clicked = elementAt(tree.nodes, x, y, purpose)
  const control = clicked && purpose === 'check' ? controlOf(tree, clicked) : null
  const forState = pick === 'repickEnabled'
  if (isOnKeyboard(tree, x, y)) {
    if (pick) return { hint: pickHint(recording) }
    // Keys come and go with the phone's keyboard, and would be the letters of a password. What is
    // behind it can't be tapped
    if (!clicked || isTypingKey(clicked)) {
      return { hint: hidesKeyboard(recording) ? hiddenHint(recording) : 'keyboard' }
    }
  }
  let node = forState ? control : clicked
  if (!node) return { hint: purpose === 'check' && !forState ? 'noText' : 'nothingHere' }
  if (isInWebView(node)) return { hint: 'webView' }
  if (!pick && tapsAnother(tree, node)) {
    const isCard = phone.os === 'android' && node.tappable
    const part = isCard ? partOfCard(tree, node, x, y) : null
    if (!part) return { hint: isCard ? 'buttonInMiddle' : 'nothingHere' }
    node = part
  }
  const { of: shown } = secrecyNow(recording)
  const { mayUse } = shown
  const located = await locate(tree, node, phone, { itself: forState, mayUse })
  if (!located) {
    await readScreen(recording)
    return { hint: 'changed' }
  }
  const { target, element } = located
  const secrecy = fieldSecrecy(recording, node, target)
  const { secret } = secrecy
  if (pick === 'assert') {
    const found = secret ? foundText('') : await phone.text(element)
    const text = secret ? null : shown.toCheck(node, found)
    const state = control && (await locate(tree, control, phone, { itself: true, mayUse }))
    openChecks(
      recording,
      pick,
      { target, control: state?.target ?? null, text, field: node.field },
      secrecy
    )
    return {}
  }
  if (pick) {
    // Ended meanwhile, or it is for another step now
    if (recording.pick !== pick) return {}
    endPick(recording, { element: target, secret })
    return {}
  }
  return pressOrChoose(recording, node, { target, element, name: nameOf(node, mayUse) }, secrecy)
}

interface FieldSecrecy {
  secret: boolean
  signs: FieldNames[]
}

function fieldSecrecy(recording: Recording, node: TreeNode, target: ElementTarget): FieldSecrecy {
  const { tree, known } = recording
  const { field } = node
  // One that shows its password now is no password field to the phone
  const signs = field ? signsOnScreen(tree, node, target) : []
  // Its placeholder can change along with that, but not what is in it
  const secret =
    secrecyNow(recording).of.isSecret(node) ||
    // The way that was chosen can tell more than the names on the screen
    known.isField(signs)
  return { secret, signs }
}

function openChecks(
  recording: Recording,
  pick: PhonePick | null,
  checked: CheckedElement,
  { secret, signs }: FieldSecrecy
): void {
  // Known by its content only: typing into it later is typing a password too
  if (checked.field && secret) recording.known.addField(signs)
  // Stopped, or no longer picking: a menu would come from nowhere
  if (current !== recording || recording.pick !== pick) return
  endPick(recording, { cancelled: true, reason: 'asserted' })
  showCheckMenu(checked, (message: AssertionMessage) => {
    if (current !== recording) return
    foldSwipes(recording, checked.target)
    send('add-assertion-step', message)
  })
}

/** Taps it and records that. A field is only chosen: typing goes to it next. */
async function pressOrChoose(
  recording: Recording,
  node: TreeNode,
  { target, element, name }: { target: ElementTarget; element: string; name: string },
  { secret, signs }: FieldSecrecy
): Promise<MobileActionResult> {
  const { tree } = recording
  if (node.field) {
    // Picking began meanwhile, which leaves no field chosen
    if (recording.pick) return {}
    recording.field = { target, secret, signs }
    return { field: { name, secret } }
  }
  await recording.phone.tap(element)
  record(recording, { id: randomUUID(), kind: 'click', element: target })
  recording.messageButton = messageButtonIn(tree, target)
  await readScreen(recording)
  return {}
}

function select(recording: Recording, selected: Omit<Selected, 'asking'> | null): void {
  recording.selected?.asking.abort()
  recording.selected = selected && { ...selected, asking: new AbortController() }
}

/** What may be shown of the screen, decided again when a password became known */
function secrecyNow(recording: Recording): NonNullable<Recording['secrecy']> {
  const { tree, known, revision, secrecy, typesSecret } = recording
  const { size } = known
  if (secrecy?.revision === revision && secrecy.size === size) return secrecy
  const seen = { fields: [...recording.hidden.values()], typesSecret }
  return (recording.secrecy = { of: secrecyOf(tree, known, seen), revision, size })
}

/** Why a tap on this element would be none; the same as for a click on the picture */
function whyNoTap(recording: Recording, node: TreeNode): MobileHint | null {
  const { tree } = recording
  const { x, y, width, height } = node.rect
  if (isOnKeyboard(tree, x + width / 2, y + height / 2) && isTypingKey(node)) {
    return hidesKeyboard(recording) ? hiddenHint(recording) : 'keyboard'
  }
  if (!tapsAnother(tree, node)) return null
  return tree.os === 'android' && node.tappable ? 'buttonInMiddle' : 'nothingHere'
}

/** Why this element is none for the step that gets another one */
function whyNoPick(recording: Recording, node: TreeNode): MobileHint | null {
  const { tree, pick } = recording
  if (node.keyboard) return pickHint(recording)
  if ((pick === 'repickCheck' || pick === 'repickText') && !node.hasText) return 'noText'
  if (pick === 'repickEnabled' && controlOf(tree, node) !== node) return 'notOnOff'
  return null
}

/** Does something with the element that Inspect shows, found by the option that was chosen */
async function useSelected(
  recording: Recording,
  { element: number, option, purpose }: Extract<MobileAction, { kind: 'use' }>
): Promise<MobileActionResult> {
  const { phone, tree, selected, pick, revision } = recording
  const node = selected?.revision === revision ? selected.node : null
  if (!selected || !node || tree.nodes[number] !== node) return { hint: 'changed' }
  if (isInWebView(node)) return { hint: 'webView' }
  const candidate = selected.candidates[option]
  if (!candidate) return { hint: 'changed' }
  // A step gets its element while one is picked, and nothing else happens then
  if ((purpose === 'repick') !== !!pick && purpose !== 'copy') return {}
  if (purpose !== 'copy' && !node.visible) return { hint: 'notVisible' }
  const refused =
    purpose === 'copy'
      ? null
      : purpose === 'tap'
        ? whyNoTap(recording, node)
        : whyNoPick(recording, node)
  if (refused) return { hint: refused }
  const proof = await prove(phone, candidate)
  if (current !== recording) return {}
  // Another element is selected by now, and what is typed next would go to this one
  const isStill = (): boolean => recording.selected === selected
  if (!isStill()) return {}
  if (!proof?.element) {
    await readScreen(recording)
    return { hint: 'changed' }
  }
  const { target } = candidate
  if (purpose === 'copy') return { ruby: rubyToFind(target) }
  const { element } = proof
  const { of: shown } = secrecyNow(recording)
  const secrecy = fieldSecrecy(recording, node, target)
  const finds = findsOnPhone(candidate, node, proof)
  const isItself = finds.what === 'only'
  const isSameText = saysTheSame(finds)
  if (purpose === 'tap') {
    const name = nameOf(node, shown.mayUse)
    return pressOrChoose(recording, node, { target, element, name }, secrecy)
  }
  if (purpose === 'repick') {
    if (recording.pick !== pick) return {}
    // Around it could be another button, which is on when this one is off
    if (pick === 'repickEnabled' && !isItself) return { hint: 'notOnOff' }
    // It would compare what the other one says
    if (pick === 'repickText' && !isSameText) return { hint: 'notOnlyThis' }
    endPick(recording, { element: target, secret: secrecy.secret })
    return {}
  }
  const found = secrecy.secret || !isSameText ? null : await phone.text(element)
  const text = found && shown.toCheck(node, found)
  const control = await controlTarget(recording, node, isItself ? target : null)
  if (!isStill()) return {}
  const notItself = !isSameText && !secrecy.secret
  openChecks(recording, null, { target, control, text, field: node.field, notItself }, secrecy)
  return {}
}

/** How a test finds what is on or off here: `own` when that is the element itself */
async function controlTarget(
  recording: Recording,
  node: TreeNode,
  own: ElementTarget | null
): Promise<ElementTarget | null> {
  const { tree, phone } = recording
  const control = controlOf(tree, node)
  if (!control) return null
  if (control === node && own) return own
  const { mayUse } = secrecyNow(recording).of
  return (await locate(tree, control, phone, { itself: true, mayUse }))?.target ?? null
}

/** A keyboard takes the lower half of the screen at most, or nearly all of one on its side */
const mayMeetKeyboard = ({ rect }: TreeNode, { width, height }: ScreenTree): boolean =>
  width > height || rect.y + rect.height > height / 2

async function swipe(
  recording: Recording,
  { fromX, fromY, toX, toY }: Extract<MobileAction, { kind: 'swipe' }>
): Promise<MobileActionResult> {
  const { phone } = recording
  // Up on this picture is another direction on the phone
  if (recording.turned) return { hint: 'unreadable' }
  const { os } = phone
  const [across, down] = [toX - fromX, toY - fromY]
  const vertical = Math.abs(down) >= Math.abs(across)
  const direction = vertical ? (down < 0 ? 'up' : 'down') : across < 0 ? 'left' : 'right'
  const listUnder = (): { under: TreeNode | null; hint?: MobileHint } => {
    const lists = recording.tree.nodes.filter(({ scrollable }) => scrollable)
    const under = elementAt(lists, fromX, fromY, 'tap')
    if (under && isInWebView(under)) return { under, hint: 'webView' }
    // An Android swipe without an element starts at the screen's edge, which leaves the app
    return { under, ...(!under && os === 'android' && { hint: 'notScrollable' }) }
  }
  let { under, hint } = listUnder()
  if (hint) return { hint }
  // The swiped element goes on behind the keyboard, and Android would swipe across the keys
  const keyboard = os === 'android' ? await phone.hideKeyboard() : 'none'
  if (keyboard === 'stuck' && under && mayMeetKeyboard(under, recording.tree)) {
    return { hint: 'keyboardOpen' }
  }
  if (keyboard === 'closed') {
    recording.closedKeyboard = true
    // Closing it moves things, and gives lists back their place
    await readScreen(recording)
    if (current !== recording) return {}
    ;({ under, hint } = listUnder())
    if (hint) return { hint }
  }
  const { tree } = recording
  const { mayUse } = secrecyNow(recording).of
  const located = under && (await locate(tree, under, phone, { mayUse }))
  if (under && !located) {
    await readScreen(recording)
    return { hint: 'changed' }
  }
  await phone.swipe(direction, located?.element ?? null)
  const closesKeyboard = recording.closedKeyboard
  recording.closedKeyboard = false
  const step: Step = {
    id: randomUUID(),
    kind: 'swipe',
    os,
    direction,
    ...(located && { element: located.target }),
    ...(closesKeyboard && { closesKeyboard })
  }
  if (vertical) {
    recording.beforeSwipes ??= tree
    recording.swipes.push({
      id: step.id,
      list: located?.target ?? null,
      closesKeyboard,
      isFirstList: under === tree.nodes.find(({ scrollable }) => scrollable)
    })
    say(recording, { type: 'step', step })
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
  const { target: element, secret, signs } = field
  recording.typesSecret = secret
  const id = randomUUID()
  if (action.kind === 'tapField') {
    await phone.tap(await phone.find(element))
    record(recording, { id, kind: 'click', element })
  } else {
    const text = action.kind === 'type' ? action.text : ''
    await phone.clear(await phone.find(element))
    if (text !== '') await phone.type(await phone.find(element), text)
    if (secret) recording.known.addField(signs, text)
    else recording.known.addPlain(text)
    // What was typed into a password field goes nowhere else
    record(
      recording,
      secret && text !== ''
        ? { id, kind: 'type', element, text: '', secret: true }
        : { id, kind: 'type', element, text }
    )
  }
  await readScreen(recording)
  return hidesKeyboard(recording) ? { hint: hiddenHint(recording) } : {}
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
        const { messageButton, readable, tree } = recording
        // A test is faster than people: while the message is still closing, Back is lost on it
        if (messageButton && readable && !messageButton.isIn(tree)) {
          record(recording, {
            id: randomUUID(),
            kind: 'wait',
            element: messageButton.target,
            until: 'hidden'
          })
        }
        record(recording, { id: randomUUID(), kind: 'back' })
        await readScreen(recording)
        return {}
      })
    case 'refresh':
      return readScreen(recording).then(() => ({}))
    case 'use':
      return useSelected(recording, action)
  }
}

/** What stands in the way of an action when the screen couldn't be read */
const hintFor = (recording: Recording, hint?: MobileHint): MobileHint | undefined =>
  recording.readable ? hint : 'unreadable'

/**
 * 'finish-phone-action': what the running action records, or the last one did. Stopping asks
 * this first, so the step the phone is just doing isn't lost.
 */
export async function finishPhoneAction(): Promise<PhoneRecorded[]> {
  const action = current?.action
  if (!action) return []
  await action.recorded
  return action.said
}

/**
 * After an action failed: shows the screen as it is now. Without even a picture the phone may be
 * gone, so its own tools are asked, as Appium only says that something went wrong.
 */
async function afterFailure(recording: Recording): Promise<MobileHint> {
  try {
    await readScreen(recording)
    return 'failed'
  } catch (error) {
    if (isOver(error)) return 'ended'
    return (await deviceRuns(recording.phone.os, recording.udid)) === false ? 'ended' : 'noAnswer'
  }
}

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
  // Appium does one thing after the other: what is still to be asked would come first
  if (recording.selected) select(recording, recording.selected)
  let end = (): void => {}
  const recorded = new Promise<void>((resolve) => (end = resolve))
  recording.action = { said: [], recorded, end }
  try {
    const { hint, ...result } = await perform(recording, action)
    const said = hintFor(recording, hint)
    return { ...result, ...(said && { hint: said }), revision: recording.revision }
  } catch (error) {
    if (current !== recording) return {}
    safeWarn('An action on the phone failed:', action.kind, messageOf(error))
    const hint = isOver(error) ? 'ended' : await afterFailure(recording)
    // Stopped while that was being found out
    if (current !== recording) return {}
    if (hint === 'ended') await stopPhoneRecording()
    return {
      hint: hint === 'failed' ? hintFor(recording, hint) : hint,
      revision: recording.revision
    }
  } finally {
    end()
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
  const { signal } = recording.replay
  recording.known.addSteps(steps, process.env)
  const lastTyped = steps.filter(({ kind }) => kind === 'type').at(-1)
  recording.typesSecret = !!lastTyped && isSecretStep(lastTyped)
  // As when it is recorded: only a check can come between the message and going back
  const last = steps.filter(({ kind }) => kind !== 'assert').at(-1)
  let messageButton: MessageButton | null = null
  const phone = recording.phone.until(signal)
  const lookForMessage = async (target: ElementTarget): Promise<void> => {
    // The tap itself says what is wrong with the phone
    const tree = await phone.screen({ atOnce: true }).then(
      (shown) => shown.tree,
      () => null
    )
    if (tree) messageButton = messageButtonIn(tree, target)
  }
  try {
    const result = await replayOnPhone(phone, steps, {
      timeoutMs: appState.recorderSettings.explicitWait * 1000,
      signal,
      onProgress: (done, skipped) =>
        send('replay-progress', { current: done, total: steps.length, skipped }),
      beforeTap: (step) =>
        phone.os === 'android' && step.id === last?.id && step.kind === 'click'
          ? lookForMessage(step.element)
          : undefined
    })
    recording.messageButton = messageButton
    // Cancelling ends the recording: nobody waits for another picture
    if (current === recording && !result.cancelled) await readScreen(recording)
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

/** The recording, while the window asks about the screen it shows */
const showing = (revision: unknown): Recording | null =>
  current && current.revision === revision && current.readable ? current : null

const why = (): { hint: MobileHint } => ({
  hint: !current ? 'ended' : current.readable ? 'changed' : 'unreadable'
})

/** What the window means, and the option it was found again with */
function whichElement(
  recording: Recording,
  which: unknown
): { node: TreeNode; by?: Candidate } | 'gone' | MobileHint | null {
  const { tree, selected, revision, pick } = recording
  if (typeof which !== 'object' || which === null) return null
  const { x, y, after, element, around, again } = which as Record<string, unknown>
  if (isNumber(x) && isNumber(y)) {
    if (isBehindKeyboard(tree, x, y, !hidesKeyboard(recording))) {
      return pick ? pickHint(recording) : overHint(recording)
    }
    const all = elementsAt(tree, x, y)
    const at = isNumberOf(after) ? all.indexOf(tree.nodes[after]) : -1
    const node = all[(at + 1) % all.length]
    return node ? { node } : null
  }
  if (isNumberOf(again)) {
    const by = selected?.candidates[again]
    const node =
      selected && by && selected.revision !== revision ? findAgain(tree, selected.node, by) : null
    return node ? { node, by } : 'gone'
  }
  const given = isNumberOf(element) ? tree.nodes[element] : undefined
  if (given) return { node: given }
  const inner = isNumberOf(around) ? tree.nodes[around] : undefined
  const outer = inner && elementAround(inner)
  return outer ? { node: outer } : null
}

const isSameWay = (a: Candidate, b: Candidate): boolean =>
  a.way === b.way &&
  // The place of the same element can have become another one
  (a.way === 'place' || JSON.stringify(a.target.locator) === JSON.stringify(b.target.locator))

/** 'inspect-phone-element': what an element is and how a test finds it. Asks the phone nothing. */
export function inspectOnPhone(revision: unknown, which: unknown): InspectAnswer {
  const recording = showing(revision)
  if (!recording) return why()
  const found = whichElement(recording, which as InspectWhich)
  recording.field = null
  if (!found || typeof found === 'string') {
    select(recording, null)
    return { hint: found ?? 'nothingHere' }
  }
  const { node, by } = found
  const { element, candidates } = describeElement(recording.tree, node, secrecyNow(recording).of)
  select(recording, { revision: recording.revision, node, candidates })
  const same = by ? candidates.findIndex((candidate) => isSameWay(candidate, by)) : -1
  const chosen = same !== -1 && canUse(element.options[same].finds) ? same : element.chosen
  const kept = same !== -1 && chosen === same
  return { ...element, chosen, revision: recording.revision, ...(kept && { kept }) }
}

/** 'prove-phone-option': what an option finds on the phone itself */
export async function proveOnPhone(
  revision: unknown,
  element: unknown,
  option: unknown
): Promise<ProofAnswer> {
  const recording = showing(revision)
  const selected = recording?.selected
  if (!recording || !selected || recording.busy) return null
  const { node, asking, candidates } = selected
  const candidate = isNumberOf(option) ? candidates[option] : undefined
  if (selected.revision !== revision || !candidate) return null
  if (!isNumberOf(element) || recording.tree.nodes[element] !== node) return null
  const isStill = (): boolean => current === recording && !asking.signal.aborted
  try {
    const proof = await prove(recording.phone.until(asking.signal), candidate)
    return isStill() ? findsOnPhone(candidate, node, proof) : null
  } catch (error) {
    if (!isStill()) return null
    safeWarn('Asking the phone for an element failed:', messageOf(error))
    if (!isOver(error)) return { hint: 'noAnswer' }
    await stopPhoneRecording()
    return { hint: 'ended' }
  }
}

const MAX_SEARCH = 200

/** 'search-phone-elements': the numbers of the elements that say this */
export function searchOnPhone(revision: unknown, text: unknown): number[] {
  const recording = showing(revision)
  if (!recording || typeof text !== 'string' || text.length > MAX_SEARCH) return []
  const secrecy = secrecyNow(recording)
  secrecy.searched ??= searchTexts(recording.tree, secrecy.of)
  return search(secrecy.searched, text)
}

/** 'get-phone-tree': every element of the screen, in its order */
export function phoneTree(revision: unknown): TreeRow[] {
  const recording = showing(revision)
  return recording ? treeRows(recording.tree, secrecyNow(recording).of) : []
}

/** 'get-phone-attributes': what the phone reports for one element */
export function phoneAttributes(revision: unknown, element: unknown): RawAttribute[] {
  const recording = showing(revision)
  const node = recording && isNumberOf(element) ? recording.tree.nodes[element] : undefined
  return recording && node ? rawAttributes(node, secrecyNow(recording).of) : []
}
