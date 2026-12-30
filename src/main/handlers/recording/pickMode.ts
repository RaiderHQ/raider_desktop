import { webContents, type WebContents } from 'electron'
import { appState } from '../appState'
import { toElementTarget, type LabelHints } from './recorderEvent'
import { foundText, type FoundText } from '../../../shared/foundText'
import type { PickPurpose, PickResult } from '../../../shared/types/pick'
import { isPhoneRecording } from '../mobile/recorder/active'
import { setPhonePick } from '../mobile/recorder/recorder'
import { showAssertionContextMenu, type AssertionMenuRequest } from './assertionContextMenu'
import { isPasswordField } from './pageSecrets'

// Stops watching the guest for navigation; set while pick mode is on
let unwatchGuest: (() => void) | null = null
// Bumped whenever pick mode ends: a pick still waiting for the page to settle never starts
let pickGeneration = 0

/** How long the page must have stopped loading before picking starts */
export const PICK_SETTLE_MS = 300
/** Picking starts after this long even if the page is still loading */
const PICK_SETTLE_TIMEOUT_MS = 10_000

function guest(): WebContents | null {
  if (appState.recorderWebContentsId === null) return null
  const wc = webContents.fromId(appState.recorderWebContentsId)
  return wc && !wc.isDestroyed() ? wc : null
}

function sendResult(result: PickResult): void {
  appState.mainWindow?.webContents.send('recorder-picked', result)
}

/** Ends pick mode in main and in the guest; with a result, tells the app why it ended */
function endPickMode(result?: PickResult): void {
  pickGeneration++
  if (!appState.pickMode) return
  appState.pickMode = false
  appState.pickModeEndedAt = Date.now()
  unwatchGuest?.()
  unwatchGuest = null
  guest()?.send('recorder-pick-mode', false)
  if (result) sendResult(result)
}

type NavigationDetails = { isMainFrame?: boolean; isSameDocument?: boolean }

const leavesPage = (details: NavigationDetails): boolean =>
  !!details?.isMainFrame && !details.isSameDocument

/**
 * Resolves once the guest has stopped loading for PICK_SETTLE_MS, so a navigation the last
 * replayed click started lands before picking does; after PICK_SETTLE_TIMEOUT_MS regardless.
 */
function settled(wc: WebContents): Promise<void> {
  return new Promise((resolve) => {
    let quiet: ReturnType<typeof setTimeout> | undefined
    const done = (): void => {
      clearTimeout(quiet)
      clearTimeout(deadline)
      wc.removeListener('did-start-navigation', onNavigate)
      wc.removeListener('did-start-loading', onStart)
      wc.removeListener('did-stop-loading', check)
      wc.removeListener('destroyed', done)
      resolve()
    }
    const check = (): void => {
      clearTimeout(quiet)
      if (wc.isDestroyed() || !wc.isLoading()) quiet = setTimeout(done, PICK_SETTLE_MS)
    }
    const onStart = (): void => clearTimeout(quiet)
    const onNavigate = (details: NavigationDetails): void => {
      if (leavesPage(details)) clearTimeout(quiet)
    }
    const deadline = setTimeout(done, PICK_SETTLE_TIMEOUT_MS)
    wc.on('did-start-navigation', onNavigate)
    wc.on('did-start-loading', onStart)
    wc.on('did-stop-loading', check)
    wc.on('destroyed', done)
    check()
  })
}

// Main is the one source of truth for picking. A new page loads the preload with picking
// off, so a navigation while picking ends it here too, as a cancel that says the page changed;
// the app tells the user to try again. Pick mode is never carried over to the new page.
function watchGuest(wc: WebContents): () => void {
  const onNavigate = (details: NavigationDetails): void => {
    if (leavesPage(details)) endPickMode({ cancelled: true, reason: 'navigated' })
  }
  const onDestroyed = (): void => endPickMode({ cancelled: true })
  wc.on('did-start-navigation', onNavigate)
  wc.on('destroyed', onDestroyed)
  return (): void => {
    wc.removeListener('did-start-navigation', onNavigate)
    wc.removeListener('destroyed', onDestroyed)
  }
}

/** Tells the guest to pick; for a check it picks the very element clicked, not the button around */
function startPicking(wc: WebContents | null): void {
  if (appState.pickPurpose === 'assert') wc?.send('recorder-pick-mode', true, 'assert')
  else wc?.send('recorder-pick-mode', true)
}

/**
 * Turns pick mode off at once, or on once the page has settled (see `settled`). Fails when
 * there is no recorder page, or when picking was ended or the page went away meanwhile.
 */
export async function setPickMode(
  on: boolean,
  purpose: 'repick' | 'assert' = 'repick'
): Promise<{ success: boolean }> {
  if (!on) {
    endPickMode()
    return { success: true }
  }
  // Picking covers the top frame only: the recorder preload doesn't run in iframes, so a click
  // inside one picks nothing. The app doesn't offer picking for steps inside frames.
  const wc = guest()
  if (!wc) return { success: false }
  if (!appState.pickMode) {
    const generation = pickGeneration
    await settled(wc)
    if (generation !== pickGeneration || guest()?.id !== wc.id) return { success: false }
    if (!appState.pickMode) {
      appState.pickMode = true
      appState.pickPurpose = purpose
      unwatchGuest = watchGuest(wc)
    }
  }
  startPicking(wc)
  return { success: true }
}

const isPurpose = (value: unknown): value is PickPurpose =>
  value === 'repick' ||
  value === 'repickCheck' ||
  value === 'repickText' ||
  value === 'repickEnabled' ||
  value === 'assert'

/** Only the app window may switch pick mode; the guest page never can */
export async function handleSetPickMode(
  senderId: number,
  on: unknown,
  purpose?: unknown
): Promise<{ success: boolean }> {
  if (senderId !== appState.mainWindow?.webContents.id) return { success: false }
  if (purpose !== undefined && !isPurpose(purpose)) return { success: false }
  if (isPhoneRecording()) return { success: setPhonePick(on === true ? (purpose ?? 'repick') : null) }
  return setPickMode(on === true, purpose === 'assert' ? 'assert' : 'repick')
}

// The guest page is untrusted: accept its messages only while picking, and only from the recorder
const fromPickingGuest = (senderId: number): boolean =>
  appState.pickMode && senderId === appState.recorderWebContentsId

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Text from the untrusted page, capped so a hostile page can't flood the menu */
const capped = (v: unknown, max: number): string | undefined => text(v)?.slice(0, max)

const found = (v: unknown, max: number): FoundText | undefined => {
  const read = capped(v, max)
  return read === undefined ? undefined : foundText(read)
}

const LOCATOR_KEYS = ['by', 'role', 'name', 'nameFrom', 'tag', 'text', 'attribute', 'value']

/** Known string keys only, each capped */
function knownKeys(v: unknown): Record<string, unknown> | undefined {
  if (typeof v !== 'object' || v === null) return undefined
  const d = v as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of LOCATOR_KEYS) {
    const value = capped(d[key], 500)
    if (value !== undefined) out[key] = value
  }
  return out
}

/** The page's locator rebuilt from known keys only, each string capped; the step still validates it */
function locatorFrom(v: unknown): unknown {
  const out = knownKeys(v)
  if (!out) return undefined
  const d = v as Record<string, unknown>
  if (typeof d.positional === 'boolean') out.positional = d.positional
  if (d.by === 'within') {
    out.container = knownKeys(d.container)
    out.inner = d.inner === null ? null : knownKeys(d.inner)
  }
  return out
}

const selectorFrom = (
  d: Record<string, unknown>
): { selector: string; strategy: string; locator: unknown } => ({
  selector: capped(d.selector, 2000) ?? '',
  strategy: capped(d.strategy, 32) ?? '',
  locator: locatorFrom(d.locator)
})

/** Validates what the untrusted page sent for the assertion menu: strings only, each capped */
export function assertionRequestFrom(data: unknown): AssertionMenuRequest | null {
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  return {
    ...selectorFrom(d),
    ...(typeof d.plain === 'object' && d.plain !== null
      ? { plain: selectorFrom(d.plain as Record<string, unknown>) }
      : {}),
    ariaLabel: capped(d.ariaLabel, 200),
    placeholder: capped(d.placeholder, 200),
    // The full text, for an exact-text check; the pick path's `innerText` is only a label hint
    // (empty for a region), so the pick path sends the full text as `elementText` too
    elementText: found(d.elementText ?? d.innerText, 2000),
    labelText: capped(d.innerText ?? d.elementText, 200),
    elementValue: found(d.elementValue, 500),
    inputType: capped(d.inputType, 32),
    ...(typeof d.secret === 'boolean' ? { secret: d.secret } : {}),
    fieldLabel: capped(d.fieldLabel, 200),
    reused: d.reused === true,
    pageTitle: capped(d.pageTitle, 300),
    pageUrl: capped(d.pageUrl, 2000)
  }
}

/** A right-click in the recorder page: only the recorder may ask for the assertion menu */
export function handleShowAssertionContextMenu(senderId: number, data: unknown): void {
  if (appState.recorderWebContentsId === null || senderId !== appState.recorderWebContentsId) {
    return
  }
  // While picking, a right-click must not open a second menu over the pick
  if (appState.pickMode) return
  const request = assertionRequestFrom(data)
  if (request) showAssertionContextMenu(null, request)
}

export function handleRecorderPicked(senderId: number, data: unknown): void {
  if (!fromPickingGuest(senderId)) return
  const request = assertionRequestFrom(data)
  if (!request) return
  const hints: LabelHints = {
    innerText: request.labelText,
    ariaLabel: request.ariaLabel,
    placeholder: request.placeholder,
    locator: request.locator
  }
  const element = toElementTarget(request.strategy, request.selector, hints)
  // Nothing usable to find it by: the guest has already stopped, so keep it picking
  if (!element) {
    startPicking(guest())
    return
  }
  if (appState.pickPurpose === 'assert') {
    // Pick mode ends first: a popup that blocks or throws must not leave it on
    endPickMode({ cancelled: true, reason: 'asserted' })
    showAssertionContextMenu(null, request)
    return
  }
  const { plain } = request
  const plainElement =
    plain && toElementTarget(plain.strategy, plain.selector, { ...hints, locator: plain.locator })
  endPickMode({
    element,
    ...(plainElement ? { plain: plainElement } : {}),
    ...(request.secret !== undefined ? { secret: isPasswordField({ ...request, element }) } : {})
  })
}

export function handleRecorderPickCancelled(senderId: number): void {
  if (!fromPickingGuest(senderId)) return
  endPickMode({ cancelled: true })
}

/** Ends pick mode as a cancel, e.g. when recording stops; call it while the guest is still known */
export function cancelPickMode(): void {
  endPickMode({ cancelled: true })
}
