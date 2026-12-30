import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import useRecorderStore from '@foundation/Stores/recorderStore'
import type { RecordingTarget } from '@foundation/Stores/recorderStore'
import useProjectStore from '@foundation/Stores/projectStore'
import useRubyStore from '@foundation/Stores/rubyStore'
import useRunOutputStore from '@foundation/Stores/runOutputStore'
import { useRunStore } from '@foundation/Stores/runStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import { handleSaveResult } from '@foundation/saveResult'
import { testKeyOf, toRouteParam } from '@foundation/testKey'
import type { TestKey } from '@foundation/testKey'
import { activeProjectPath } from '@foundation/activeProject'
import type { Test } from '@foundation/Types/test'
import { fieldNote, isAboutSecret, isContentCheck } from '@shared/fieldSecrecy'
import type { PendingAssertion } from '@shared/types/pendingAssertion'
import type { PickResult } from '@shared/types/pick'
import type { Step } from '@shared/types/step'
import { testOs } from '@shared/types/step'
import type { PhoneRecorded, StartRecordingResult } from '@shared/types/mobileScreen'
import { canRePick, findsByOwnText, isTextCheck } from '@shared/stepFixes'
import { useTestsSync } from './useTestsSync'
import { traceSavedOnStop, useRecordingIPC } from './useRecordingIPC'
import { takeRecorded, takenSoFar, withRecorded } from '@foundation/phoneRecorded'

export interface TestRecording {
  /** Record from the test's start URL, replacing its steps */
  start(target: RecordingTarget): Promise<void>
  /** Replay every step, then record after the last one */
  continueRecording(target: RecordingTarget): Promise<void>
  /** Replay up to `index`, then record after it */
  recordFromHere(index: number, target: RecordingTarget): Promise<void>
  /** Stop & save: save the recording to its target, then show the saved test */
  stop(): Promise<void>
  /** Stop and save the recording (or replay) without showing anything: the user is leaving */
  leave(): Promise<void>
  /** Saves a recording over a code example that its file couldn't take as a new recorded test */
  saveAsNewTest(): Promise<void>
  /** Saves the open draft's steps again (after Stop & save failed), then shows it */
  saveDraft(): Promise<void>
  /** Replay up to step `index`, then let the user pick that step's element on the page */
  rePick(index: number, corrected?: Step): Promise<RePickOutcome>
  /** Ends picking an element (or getting to it) without changing anything */
  cancelPick(): Promise<void>
  /**
   * Saves the open test, as it is in the store, once and right away after a fix (e.g. an
   * edited value): the autosave leaves that version alone. True when it saved
   */
  saveFixedTest(test: Test): Promise<boolean>
  run(): Promise<void>
  cancelReplay(): Promise<void>
  /** After the phone was closed: opens the app again, runs the steps so far and goes on */
  recordAgain(): Promise<void>
  /** The phone is being made ready for that. The steps aren't saved yet: ending it saves them */
  isRecordingAgain: boolean
  recordingUrl: string | null
  preloadPath: string | null
  isRecording: boolean
  /** A text check waiting for its expected text */
  assertionInfo: PendingAssertion | null
  setAssertionInfo(info: PendingAssertion | null): void
}

/** How picking a step's element again ended */
export type RePickOutcome =
  | { kind: 'picked' }
  | { kind: 'cancelled' }
  | { kind: 'replayFailed'; stepNumber: number }
  | { kind: 'notStarted' }

const store = useRecorderStore.getState

type Translate = (key: string, options?: Record<string, string>) => string

/** Recording, or replaying up to a step before recording */
const isBusy = (): boolean => {
  const { recordingTarget, isRecording, isReplayingToBreakpoint } = store()
  return recordingTarget !== null || isRecording || isReplayingToBreakpoint
}

/** Saves the recorded trace, if any; returns the test marked as having one when it saved */
async function saveTraceOf(projectPath: string, test: Test): Promise<Test> {
  if (!test.trace?.length) return test
  try {
    const result = await window.api.saveTrace(
      projectPath,
      test.id,
      test.trace,
      test.steps.map((s) => s.id)
    )
    if (!result.success) {
      console.error('Saving the trace failed:', result.error)
      return test
    }
  } catch (error) {
    console.error('Saving the trace failed:', error)
    return test
  }
  // A copy of the project has the same test ids, but not this trace
  if (activeProjectPath() !== projectPath) return { ...test, hasTrace: true }
  // Mark the test as it is now, if it is still open
  store().updateActiveTest((live) =>
    live && live.id === test.id ? { ...live, hasTrace: true } : live
  )
  return { ...test, hasTrace: true }
}

/** The recording started for `target` was left (saved or dropped) while it was starting */
const leftDuringStart = (target: RecordingTarget): boolean => store().recordingTarget !== target

const isMobileProject = (): boolean =>
  useProjectStore.getState().layout?.automation === 'appium'

/** Says why a recording didn't start */
function sayWhyNotStarted(t: Translate, result: StartRecordingResult, retry?: () => void): void {
  if (result.checks) {
    useMobileStore.setState({ recordingProblem: { checks: result.checks, retry } })
    return
  }
  // Cancelled: the user knows
  if (result.phoneError === 'cancelled') return
  if (result.phoneError) {
    useMobileStore.setState({ recordingProblem: { error: result.phoneError, retry } })
    return
  }
  // No address at all, or one the recorder can't open
  toast.error(
    t(result.reason === 'unsupportedUrl' ? 'recorder.unsupportedUrl' : 'recorder.noStartUrl')
  )
}

/**
 * Opens what the test is about, a website or an app on a phone, for `target`. `kept` are the
 * steps that stay; `retry` is offered when a phone couldn't be opened. False when it didn't
 * start, or the user left meanwhile.
 */
async function openRecorder(
  t: Translate,
  test: Test,
  target: RecordingTarget,
  kept: Step[],
  retry?: () => void
): Promise<boolean> {
  useMobileStore.setState({ recordingProblem: null })
  const mobile = isMobileProject()
  // An empty URL clears any earlier one, so main falls back to the project base URL
  if (!mobile) await window.api.loadUrlRequest(test.url ?? '')
  // The user may have left while this was starting: leaving already saved what there was
  if (leftDuringStart(target)) return false
  // Null: a website's steps, which only a phone's project has to hear about
  const os = testOs(kept)
  const result = await (os || (mobile && os === null)
    ? window.api.startRecordingMain(os)
    : window.api.startRecordingMain())
  if (leftDuringStart(target)) {
    if (result.success) stopAbandonedRecording()
    return false
  }
  if (!result.success) {
    store().setRecordingTarget(null)
    sayWhyNotStarted(t, result, retry)
    return false
  }
  if (!mobile) {
    store().setRecordingBrowser({ url: result.url, preloadPath: result.preloadPath })
  }
  return true
}

/** Waits briefly for the webview to mount and register its webContentsId; a phone is there */
const recorderShown = async (): Promise<void> => {
  if (!isMobileProject()) await new Promise((resolve) => setTimeout(resolve, 1500))
}

/** Stops a recording main started after the user left it, unless another one took its place */
function stopAbandonedRecording(): void {
  if (store().recordingTarget === null) window.api.stopRecordingMain()
}

/** Ends the pick waiting for the user's click; set only while one waits */
let endPick: ((result: PickResult) => void) | null = null

/** The next pick result from main, or a cancel through `endPick`, whichever comes first */
function waitForPick(): Promise<PickResult> {
  return new Promise((resolve) => {
    let unsubscribe = (): void => {}
    const finish = (result: PickResult): void => {
      // Once: leaving cancels it, and main then sends its own cancel too
      if (endPick !== finish) return
      endPick = null
      unsubscribe()
      resolve(result)
    }
    endPick = finish
    unsubscribe = window.api.onRecorderPicked(finish)
  })
}

/** Closes the recorder opened to pick an element; one the user left was already stopped */
function closePick(target: RecordingTarget): void {
  Promise.resolve(window.api.setPickMode(false)).catch((error: unknown) =>
    console.error('Ending the pick failed:', error)
  )
  store().setPickingStep(null)
  if (leftDuringStart(target)) return
  // Nothing was recorded, so main's 'recording-stopped' has no trace to save
  traceSavedOnStop()
  store().setRecordingBrowser(null)
  window.api.stopRecordingMain()
  store().setRecordingTarget(null)
}

type PickedElement = Extract<PickResult, { element: unknown }>

/**
 * Opens the recorder on the test, replays the steps before `index`, and waits for the
 * user to pick that step's element. Returns the pick, or how it ended without one. A password
 * field isn't one for a check of what is in it: picking goes on.
 * The caller closes the recorder, however this ends.
 */
async function openAndPick(
  t: Translate,
  test: Test,
  index: number,
  target: RecordingTarget
): Promise<PickedElement | RePickOutcome> {
  if (!(await openRecorder(t, test, target, test.steps))) return { kind: 'notStarted' }
  await recorderShown()
  if (leftDuringStart(target)) return { kind: 'notStarted' }

  if (index > 0) {
    const replay = await window.api.replayInWebview(test.steps.slice(0, index))
    if (leftDuringStart(target)) return { kind: 'notStarted' }
    if (replay.cancelled) return { kind: 'cancelled' }
    if (!replay.success) {
      const failedAt = test.steps.findIndex((s) => s.id === replay.failedStepId)
      // Not told which: the page didn't get as far as the step before
      return { kind: 'replayFailed', stepNumber: failedAt === -1 ? index : failedAt + 1 }
    }
  }

  // Main starts picking once the page has settled: a step that navigates lands first
  const step = test.steps[index]
  const checksEnabled =
    (step.kind === 'assert' && step.check === 'enabled') ||
    (step.kind === 'wait' && step.until === 'enabled')
  for (;;) {
    const pick = waitForPick()
    const on = await (isMobileProject() && (step.kind === 'assert' || step.kind === 'wait')
      ? window.api.setPickMode(
          true,
          checksEnabled ? 'repickEnabled' : isContentCheck(step) ? 'repickText' : 'repickCheck'
        )
      : window.api.setPickMode(true))
    if (!on.success && !leftDuringStart(target)) return { kind: 'notStarted' }
    if (!leftDuringStart(target)) store().setPickingStep(index + 1)
    const result = await pick
    if (!('element' in result)) {
      // Main ends picking when the page changes: never silently, the user tries again
      if (result.reason === 'navigated') toast.error(t('failedStep.pageChangedWhilePicking'))
      return { kind: 'cancelled' }
    }
    // The page may show the password now, or the test type it only after this step
    const secret =
      result.secret || isAboutSecret({ ...step, element: result.element } as Step, test.steps)
        ? true
        : result.secret
    if (!secret || !isContentCheck(step)) return { ...result, secret }
    toast.error(t('failedStep.pickedPassword'), { id: 'picked-password' })
    // This pick is over: what was selected for it is no longer
    store().setPickingStep(null)
  }
}

/** The test as a fix (a picked element, an edited value) saved it; the autosave leaves it alone */
let savedByFix: Test | null = null

/** Saves a fixed test once, right away; a failed save isn't retried behind the user's back */
async function saveFix(t: Translate, test: Test): Promise<boolean> {
  savedByFix = test
  try {
    const saved = await window.api.saveRecording(activeProjectPath(), test)
    return handleSaveResult(saved, test.id, t)
  } catch (error) {
    console.error('Saving the fix failed:', error)
    toast.error(t('recorder.saveFailed'), { id: 'save-failed' })
    return false
  }
}

/** Only the start page was recorded: there is nothing worth keeping */
export const isEmptyRecording = (test: Test): boolean =>
  test.steps.length === 0 ||
  (test.steps.length === 1 && ['navigate', 'openApp'].includes(test.steps[0].kind))

/** The draft as it is now: its steps live on the active test while it is open */
export const currentDraft = (): Test | null => {
  const { draftTest, activeTest } = store()
  if (!draftTest) return null
  return activeTest && activeTest.id === draftTest.id ? activeTest : draftTest
}

/** Forgets a new test nothing was recorded for (never saved). Does nothing while busy. */
export function dropEmptyDraft(): void {
  const { isRecording, isReplayingToBreakpoint, recordingTarget, activeTest } = store()
  const draft = currentDraft()
  if (!draft || isRecording || isReplayingToBreakpoint || recordingTarget) return
  if (!isEmptyRecording(draft)) return
  store().setDraftTest(null)
  if (activeTest?.id === draft.id) store().setActiveTest(null)
}

interface StopOptions {
  /** Called with the saved test's key once the save went through */
  onSaved?: (key: TestKey) => void
  /** Called when a new test was dropped because nothing was recorded */
  onDiscarded?: () => void
  /**
   * Someone is there to offer Save as a new test when a recording over a code example
   * can't be written into its file. Without it (leaving), it is saved as a new test at once
   */
  offerSaveAsNew?: boolean
  /** The user is leaving: nothing recorded stays on screen */
  leaving?: boolean
}

/**
 * Saves a stopped recording of `test` (and its trace) into the project, says where it
 * went, and refreshes the list. Returns true when it saved.
 */
async function saveStopped(
  t: Translate,
  test: Test,
  { onSaved, leaving }: StopOptions
): Promise<boolean> {
  // The trace is saved here, from the same snapshot: after a leave, nothing is left
  // listening for main's 'recording-stopped'
  traceSavedOnStop()
  // Both saves name the project of the test: main refuses one that arrives after another opened
  const projectPath = activeProjectPath()
  let result: Awaited<ReturnType<typeof window.api.saveRecording>>
  try {
    result = await window.api.saveRecording(projectPath, test)
  } catch (error) {
    console.error('Saving the test failed:', error)
    toast.error(t('recorder.saveFailed'), { id: 'save-failed' })
    return false
  }
  if (!handleSaveResult(result, test.id, t)) {
    // Say what became of the steps, so nobody wonders whether it saved
    if (result?.error === 'codeOwned') {
      toast.error(t(leaving ? 'tests.saveRefusedCodeOwnedOnLeave' : 'tests.saveRefusedCodeOwned'))
    }
    return false
  }
  // Only once the test is saved: the trace save deletes the pictures of steps it no longer has
  await saveTraceOf(projectPath, test)
  const name = result?.test?.name ?? test.name
  const file = result?.test?.file
  toast.success(file ? t('tests.saved', { name, file }) : t('tests.savedNoFile', { name }))
  // A new file changes the list (and gives the test its row)
  await useTestsListStore.getState().reload()
  onSaved?.(testKeyOf({ name: test.name, testId: test.id, ownership: 'recorded', tags: [] }))
  return true
}

type RecordOverResult = Awaited<ReturnType<typeof window.api.recordOverExample>>

/**
 * Writes a stopped recording over the code example it was bound to. When the file
 * can't take it, the steps stay in `activeTest`: offered as a new test, or saved as one.
 */
async function saveOverExample(
  t: Translate,
  target: { file: string; exampleName: string },
  test: Test | null,
  options: StopOptions
): Promise<void> {
  // A trace of this recording is only kept if it becomes a test of its own
  traceSavedOnStop()
  // Nothing recorded must not wipe the example
  if (!test || isEmptyRecording(test)) {
    if (test && store().activeTest?.id === test.id) store().setActiveTest(null)
    return
  }
  const rubyCommand = useRubyStore.getState().rubyCommand ?? ''
  let result: RecordOverResult
  try {
    result = await window.api.recordOverExample(
      target.file,
      target.exampleName,
      test.steps,
      rubyCommand
    )
  } catch (error) {
    console.error('Recording over the example failed:', error)
    result = { success: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (result.success) {
    toast.success(t('tests.saved', { name: target.exampleName, file: target.file }))
    if (store().activeTest?.id === test.id) store().setActiveTest(null)
    await useTestsListStore.getState().reload()
    return
  }
  const notUnique = result.error === 'notUnique'
  if (options.offerSaveAsNew) {
    if (!notUnique) toast.error(t('testPage.recordOverFailed', { error: result.error }))
    store().setUnsavedExample({
      reason: notUnique ? 'notUnique' : 'error',
      exampleName: target.exampleName,
      testId: test.id
    })
    return
  }
  // Leaving: nobody is left to offer Save as a new test, so nothing recorded is lost.
  // Only how that save went is said
  await saveStopped(t, test, options)
}

/**
 * Leaving with a recording over a code example on screen that its file refused: it is
 * saved as a new test, since nobody is left to offer that.
 */
let savingUnsavedFor: string | null = null
async function saveUnsavedExample(t: Translate): Promise<void> {
  const { unsavedExample: unsaved, activeTest: test } = store()
  // Once: a leave and a window-close flush can both ask
  if (!unsaved || savingUnsavedFor === unsaved.testId) return
  if (!test || test.id !== unsaved.testId) {
    store().setUnsavedExample(null)
    return
  }
  savingUnsavedFor = unsaved.testId
  try {
    // Forgotten only once saved: a failed save keeps the steps
    const saved = await saveStopped(t, test, { leaving: true })
    if (saved && store().unsavedExample?.testId === unsaved.testId) store().setUnsavedExample(null)
  } finally {
    savingUnsavedFor = null
  }
}

/** The user is leaving: saves whatever is recording, or recorded and not saved yet */
function saveOnLeave(t: Translate): Promise<void> {
  return isBusy() ? stopAndSave(t, { leaving: true }) : saveUnsavedExample(t)
}

/** Writes a draft's steps into the project; once saved it is a recorded test like any other */
async function saveDraftSteps(
  t: Translate,
  draft: Test,
  options: StopOptions
): Promise<void> {
  if (await saveStopped(t, draft, options)) {
    if (store().draftTest?.id === draft.id) store().setDraftTest(null)
  }
}

// The phone can take a few seconds for a tap or for typing
const LAST_STEP_MS = 10_000
// Closing the window waits for 3 seconds in all
const LAST_STEP_ON_LEAVE_MS = 2000

/** What the phone is just doing, once it is recorded; nothing when that takes too long */
async function lastFromPhone(waitMs: number): Promise<PhoneRecorded[]> {
  const late = new Promise<PhoneRecorded[]>((resolve) => setTimeout(() => resolve([]), waitMs))
  try {
    return await Promise.race([window.api.finishPhoneAction(), late])
  } catch (error) {
    console.error("Asking for the phone's last step failed:", error)
    return []
  }
}

/** Adds what hasn't been pushed yet to the open test, when it still is the recorded one */
function addLate(testId: string, events: PhoneRecorded[]): void {
  if (store().activeTest?.id !== testId) return
  for (const event of events) {
    if (!takeRecorded(event)) continue
    store().updateActiveTest((live) => live && { ...live, steps: withRecorded(live.steps, event) })
  }
}

const isRecordingPhone = (): boolean =>
  isMobileProject() && store().isRecording && store().recordingTarget?.kind !== 'pick'

/** Lets the phone finish the step it is doing. False when the user left meanwhile. */
let isFinishing = false
async function finishLastStep(): Promise<boolean> {
  if (isFinishing) return false
  const { recordingTarget: target, activeTest: test } = store()
  isFinishing = true
  try {
    const events = await lastFromPhone(LAST_STEP_MS)
    if (target && leftDuringStart(target)) return false
    if (test) addLate(test.id, events)
    return true
  } finally {
    isFinishing = false
  }
}

/**
 * Ends the recording (and any replay) and saves it to its target. The test is read
 * from the store when called, so later events can't change what is saved: only what a phone
 * was still doing is added.
 */
async function stopAndSave(t: Translate, options: StopOptions = {}): Promise<void> {
  if (!options.leaving && isRecordingPhone() && !(await finishLastStep())) return
  const { recordingTarget: target, activeTestSaved, activeTest: open, draftTest } = store()
  // Leaving can't keep the page waiting: another test may be open by the time the phone is done
  const before = takenSoFar()
  const last =
    options.leaving && isRecordingPhone() ? lastFromPhone(LAST_STEP_ON_LEAVE_MS) : null
  if (store().isReplayingToBreakpoint) {
    Promise.resolve(window.api.cancelReplay()).catch((error: unknown) =>
      console.error('Cancelling the replay failed:', error)
    )
    store().setIsReplayingToBreakpoint(false)
    store().setBreakpointIndex(null)
  }
  store().setRecordingBrowser(null)
  store().setAssertPicking(false)
  store().setGuideOpen(false)
  // Right away, not on main's 'recording-stopped': steps still in flight must not land anywhere
  store().setIsRecording(false)
  if (!last) window.api.stopRecordingMain()
  store().setRecordingTarget(null)
  let test = open
  if (last) {
    const events = await last
    // A recording started since then has ended this one
    stopAbandonedRecording()
    if (test) {
      const steps = events
        .filter(({ step }) => !before.has(step.id))
        .reduce(withRecorded, test.steps)
      test = { ...test, steps }
      addLate(test.id, events)
    }
  }
  if (!target) return
  switch (target.kind) {
    case 'test': {
      if (!activeTestSaved || !test) return
      await saveStopped(t, test, options)
      return
    }
    case 'draft': {
      const draft = test && draftTest && test.id === draftTest.id ? test : null
      if (!draft || isEmptyRecording(draft)) {
        // Nothing is written for it, its trace included
        traceSavedOnStop()
        store().setDraftTest(null)
        if (!options.leaving) toast(t('testPage.nothingRecorded'))
        options.onDiscarded?.()
        return
      }
      await saveDraftSteps(t, draft, options)
      return
    }
    case 'example':
      await saveOverExample(t, target, test, options)
      return
    case 'pick':
      // Nothing was recorded: a replay or a pick still waiting ends, and nothing is saved
      traceSavedOnStop()
      Promise.resolve(window.api.cancelReplay()).catch((error: unknown) =>
        console.error('Cancelling the replay failed:', error)
      )
      endPick?.({ cancelled: true })
      return
    default: {
      const unknownTarget: never = target
      throw new Error(`Unknown recording target ${JSON.stringify(unknownTarget)}`)
    }
  }
}

/**
 * Recording, replay and running for the open test. Mount it once per workspace:
 * it also keeps the open test in sync and listens to the recording IPC.
 */
export function useTestRecording(): TestRecording {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // A run started here links back to this page
  const { pathname } = useLocation()
  const recordingUrl = useRecorderStore((s) => s.recordingUrl)
  const preloadPath = useRecorderStore((s) => s.preloadPath)
  const isRecording = useRecorderStore((s) => s.isRecording)
  const hasUnsavedExample = useRecorderStore((s) => s.unsavedExample !== null)
  const activeTest = useRecorderStore((s) => s.activeTest)
  const [assertionInfo, setAssertionInfo] = useState<PendingAssertion | null>(null)

  useTestsSync()
  useRecordingIPC({ setAssertionInfo })

  const stop = useCallback(
    (): Promise<void> =>
      stopAndSave(t, {
        onSaved: (key) => navigate(`/overview/tests/${toRouteParam(key)}`),
        onDiscarded: () => navigate('/overview/tests'),
        offerSaveAsNew: true
      }),
    [t, navigate]
  )

  const leave = useCallback((): Promise<void> => saveOnLeave(t), [t])

  const saveDraft = useCallback(
    async (): Promise<void> => {
      const { activeTest: test, draftTest } = store()
      if (isBusy() || !test || !draftTest || test.id !== draftTest.id) return
      if (isEmptyRecording(test)) return
      await saveDraftSteps(t, test, {
        onSaved: (key) => navigate(`/overview/tests/${toRouteParam(key)}`)
      })
    },
    [t, navigate]
  )

  const saveAsNewTest = useCallback(async (): Promise<void> => {
    const { unsavedExample: unsaved, activeTest: test } = store()
    if (!unsaved || !test || test.id !== unsaved.testId) return
    const saved = await saveStopped(t, test, {
      onSaved: (key) => navigate(`/overview/tests/${toRouteParam(key)}`)
    })
    if (saved && store().unsavedExample?.testId === unsaved.testId) store().setUnsavedExample(null)
  }, [t, navigate])

  // Why a recording didn't start is about the test that was open
  useEffect(() => useMobileStore.setState({ recordingProblem: null }), [pathname])

  // Main holds a window close while recording (or while steps wait to be saved), so
  // they are saved first
  useEffect(() => {
    window.api.setRecordingState(isRecording || hasUnsavedExample)
  }, [isRecording, hasUnsavedExample])

  // The menu's Record / Stop & save item follows only the recording itself
  useEffect(() => {
    window.api.setMenuRecording(isRecording)
  }, [isRecording])

  useEffect(
    () =>
      window.api.onFlushRecording(() => {
        saveOnLeave(t)
          .catch((error: unknown) => console.error('Saving the recording failed:', error))
          .finally(() => window.api.flushRecordingDone())
      }),
    []
  )

  // Leaving the page while recording (or with steps not saved yet) saves them
  useEffect(
    () => (): void => {
      saveOnLeave(t).catch((error: unknown) => console.error('Saving the recording failed:', error))
      window.api.setRecordingState(false)
      window.api.setMenuRecording(false)
    },
    []
  )

  // Autosave: recorded tests are written back 500 ms after the last change. Not while
  // recording: Stop & save writes the test once, instead of every half-second. Opening a
  // test is not a change: nothing is written until it is edited
  const autosavedTestId = useRef<string | null>(activeTest?.id ?? null)
  useEffect((): (() => void) | void => {
    const opened = (activeTest?.id ?? null) !== autosavedTestId.current
    autosavedTestId.current = activeTest?.id ?? null
    if (opened || isBusy() || activeTest === savedByFix) return
    const handler = setTimeout(() => {
      const { activeTestSaved, activeTest: test, readOnlyView: view, draftTest } = store()
      if (isBusy()) return
      // Read-only tests are never written back
      if (view || (test?.ownership && test.ownership !== 'recorded')) return
      // A new test is written once, when its recording stops
      if (test && test.id === draftTest?.id) return
      if (activeTestSaved && test) {
        window.api
          .saveRecording(activeProjectPath(), test)
          .then((result) => handleSaveResult(result, test.id, t))
          .catch((error: unknown) => console.error('Saving the test failed:', error))
      }
    }, 500)
    return () => clearTimeout(handler)
  }, [activeTest])

  const start = useCallback(async (target: RecordingTarget): Promise<void> => {
    if (useProjectStore.getState().layout?.recordable === false) return
    store().setUnsavedExample(null)
    if (target.kind === 'example') {
      // The recording IPC only appends to an active test; an empty URL means the project base URL
      store().setActiveTest({
        id: crypto.randomUUID(),
        name: target.exampleName,
        url: '',
        steps: []
      })
      // Nothing saved holds it: nothing autosaves it, and saved tests' updates leave it alone
      store().setActiveTestSaved(false)
    }
    const test = store().activeTest
    if (!test) return
    store().setRecordingTarget(target)
    await openRecorder(t, test, target, [], () => void start({ ...target }))
  }, [])

  // Recording drops the steps after the point it goes on from; a cancelled replay keeps them
  const stepsBeforeReplay = useRef<{ testId: string; steps: Step[] } | null>(null)
  const recordFromHere = useCallback(
    async (index: number, target: RecordingTarget): Promise<void> => {
      const test = store().activeTest
      if (!test || useProjectStore.getState().layout?.recordable === false) return
      const { setBreakpointIndex, setFailedStepId, setIsReplayingToBreakpoint } = store()

      const stepsToReplay = test.steps.slice(0, index + 1)
      stepsBeforeReplay.current = { testId: test.id, steps: test.steps }
      store().setRecordingTarget(target)
      setBreakpointIndex(index)
      setFailedStepId(null)
      setIsReplayingToBreakpoint(true)

      // Start recording to show the embedded webview immediately
      const retry = (): void => {
        // The steps can have changed since
        const at = store().activeTest?.steps.findIndex(({ id }) => id === test.steps[index]?.id)
        if (at !== undefined && at >= 0) void recordFromHere(at, { ...target })
      }
      // A recording that ended has its own button to go on
      const offered = store().isRecording ? undefined : retry
      if (!(await openRecorder(t, test, target, stepsToReplay, offered))) {
        // Another recording, started after this one was left, has its own
        if (store().recordingTarget === null) {
          stepsBeforeReplay.current = null
          setIsReplayingToBreakpoint(false)
          setBreakpointIndex(null)
          // Going on after the phone was closed: Stop & save still has to find what to save
          if (store().isRecording) store().setRecordingTarget(target)
        }
        return
      }
      await recorderShown()
      if (leftDuringStart(target)) return

      // Replay steps directly in the embedded webview
      const result = await window.api.replayInWebview(stepsToReplay)
      stepsBeforeReplay.current = null
      if (result.cancelled || leftDuringStart(target)) return

      setIsReplayingToBreakpoint(false)
      if (!result.success) {
        setBreakpointIndex(null)
        setFailedStepId(result.failedStepId ?? null)
        toast.error(`${t('recorder.breakpoint.replayFailed')}: ${result.error ?? ''}`)
        return
      }
      // Replay can't run custom code or switch frames, so the page may not match the steps
      const skipped = result.skippedStepIds?.length ?? 0
      if (skipped > 0) {
        toast(t('recorder.breakpoint.skippedSteps', { count: skipped }), {
          icon: '⚠️',
          duration: 8000
        })
      }
    },
    []
  )

  const continueRecording = useCallback(
    async (target: RecordingTarget): Promise<void> => {
      const steps = store().activeTest?.steps ?? []
      await recordFromHere(steps.length - 1, target)
    },
    [recordFromHere]
  )

  const [isRecordingAgain, setIsRecordingAgain] = useState(false)
  const recordAgain = useCallback(async (): Promise<void> => {
    const { recordingTarget: ended, activeTest: test } = store()
    if (!ended || !test) return
    const target = { ...ended }
    setIsRecordingAgain(true)
    try {
      await (test.steps.length > 0 ? continueRecording(target) : start(target))
    } finally {
      setIsRecordingAgain(false)
    }
  }, [continueRecording, start])

  const rePick = useCallback(
    async (index: number, corrected?: Step): Promise<RePickOutcome> => {
      const test = store().activeTest
      // Only a step found by an element outside a frame, and never over another recording
      if (!test || !canRePick(test.steps, index) || isBusy()) return { kind: 'notStarted' }
      if (useProjectStore.getState().layout?.recordable === false) return { kind: 'notStarted' }
      const step = test.steps[index]
      const target: RecordingTarget = { kind: 'pick', stepId: step.id }
      store().setRecordingTarget(target)
      let picked: PickedElement | RePickOutcome
      try {
        picked = await openAndPick(t, test, index, target)
      } finally {
        // Whatever happened, the page is never left picking. Closed before the test
        // changes: nothing saves it while the recorder is open
        endPick?.({ cancelled: true })
        closePick(target)
      }
      if ('kind' in picked) return picked
      const { element, plain, secret } = picked
      const withPick = (s: Step): Step => {
        const next = { ...(corrected ?? s), element } as Step
        if (next.kind === 'assert') {
          // It was about the field before
          delete next.plainField
          if (next.check === 'valueEquals' && secret === false) {
            next.plainField = fieldNote(element)
          }
        }
        // An element found by a text can't be checked for another one
        return plain &&
          isTextCheck(next) &&
          !findsByOwnText(element, next.check, next.expected ?? '')
          ? { ...next, element: plain }
          : next
      }

      // Only what the step is found by changes, and a value corrected with it: its id and kind stay
      store().updateActiveTest((prev) =>
        prev && prev.id === test.id
          ? {
              ...prev,
              steps: prev.steps.map((s) => (s.id === step.id ? withPick(s) : s))
            }
          : prev
      )
      const { activeTestSaved, activeTest: fixedTest } = store()
      if (!activeTestSaved || !fixedTest || fixedTest.id !== test.id) return { kind: 'cancelled' }
      return (await saveFix(t, fixedTest)) ? { kind: 'picked' } : { kind: 'cancelled' }
    },
    [t]
  )

  const saveFixedTest = useCallback(
    (test: Test): Promise<boolean> => saveFix(t, test),
    [t]
  )

  const cancelPick = useCallback((): Promise<void> => stopAndSave(t), [t])

  const run = useCallback(async (): Promise<void> => {
    const { activeTestSaved, activeTest: test, readOnlyView: view, setIsRunning } = store()
    const startLive = (file: string, label: string): void => {
      void useRunStore
        .getState()
        .start({ kind: 'files', files: [file] }, { route: pathname, label })
    }
    // Tests that are code run straight from their file, never from a copy of the steps
    const codeFile =
      view?.file ?? (test?.ownership && test.ownership !== 'recorded' ? test.file : undefined)
    if (codeFile) {
      startLive(codeFile, view ? (store().readOnlyTitle ?? '') : (test?.name ?? ''))
      return
    }
    if (!activeTestSaved || !test?.id) return
    try {
      // The test itself goes along, so a pending autosave can't make the run use older steps
      const prepared = await window.api.prepareTestRun(activeProjectPath(), test.id, test)
      if ('error' in prepared) {
        toast.error(prepared.error)
        return
      }
      if (prepared.mode === 'files') {
        startLive(prepared.file, test.name)
        return
      }
    } catch (error) {
      console.error('Preparing the test run failed:', error)
      toast.error(t('recorder.runFailed'))
      return
    }
    // Projects that can't keep recorded tests as files run a temporary copy of the steps
    const cmd = useRubyStore.getState().rubyCommand
    if (!cmd) {
      toast.error(t('recorder.noRuby'))
      return
    }
    const { setRunOutput, setRunResult } = useRunOutputStore.getState()
    const path = useProjectStore.getState().projectPath
    setIsRunning(true)
    setRunOutput(`Running test: ${test.name}...`)
    try {
      const result = await window.api.runTest(test.id, path || '.', cmd, test)
      setRunResult(result.output, result.success)
    } catch (error) {
      console.error('Running the test failed:', error)
      setRunResult(t('recorder.runFailed'), false)
    }
    setIsRunning(false)
  }, [pathname, t])

  const cancelReplay = useCallback(async (): Promise<void> => {
    const before = stepsBeforeReplay.current
    stepsBeforeReplay.current = null
    await window.api.cancelReplay()
    store().setIsReplayingToBreakpoint(false)
    store().setBreakpointIndex(null)
    store().setRecordingBrowser(null)
    store().setRecordingTarget(null)
    window.api.stopRecordingMain()
    if (before) {
      store().updateActiveTest((prev) =>
        prev && prev.id === before.testId ? { ...prev, steps: before.steps } : prev
      )
    }
  }, [])

  return {
    start,
    continueRecording,
    recordFromHere,
    stop,
    leave,
    saveAsNewTest,
    saveDraft,
    rePick,
    cancelPick,
    saveFixedTest,
    run,
    cancelReplay,
    recordAgain,
    isRecordingAgain,
    recordingUrl,
    preloadPath,
    isRecording,
    assertionInfo,
    setAssertionInfo
  }
}
