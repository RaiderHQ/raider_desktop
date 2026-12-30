import { create } from 'zustand'
import toast from 'react-hot-toast'
import i18n from 'i18next'
import useProjectStore from '@foundation/Stores/projectStore'
import useRubyStore from '@foundation/Stores/rubyStore'
import { loadRunSettings, loginStateFor, workersFor } from '@foundation/run/runSettings'
import { notifyRunFinished } from '@foundation/run/notifyRunFinished'
import { reduceRun, viewFromActiveRun, type RunView } from '@foundation/run/runModel'
import { onOtherPhone, recordedIn, type OtherPhone } from '@foundation/run/otherPhone'
import type { RunEvent, RunScope, StartRunResult } from '@shared/types/runEvents'
import type { IphoneProblem, MobileCheck } from '@shared/types/mobile'
import type { GemCliError } from '@shared/types/schedules'

/** Where a run was started from, so the panel can link back to it. */
export interface RunOrigin {
  route: string
  label: string
}

/** A mobile run that didn't start because something it needs is missing, kept to try again */
export interface MobileNotReady {
  checks: MobileCheck[]
  /** Set when nothing is missing, but the tests could run on a device that wasn't chosen */
  unsure?: UnsureDevice
  /** The tests run on a real iPhone, where nothing may be skipped */
  iphone?: true
  scope: RunScope
  origin: RunOrigin
}

/** The project's file has to be changed first, so this can't be a message that goes away */
export type UnsureDevice =
  | { reason: 'anyPhone' }
  /** Which devices are connected couldn't be found out */
  | { reason: 'unknownPhones' }
  /** The ids of the connected devices the tests could run on */
  | { reason: 'otherPhone'; devices: string[] }
  /** A question about a real iPhone, or what is wrong with it */
  | { reason: 'iphone'; problem: IphoneProblem }

/** A run with tests that may not work on this kind of phone, waiting for the user's yes */
export interface OtherPhoneRun extends OtherPhone {
  scope: RunScope
  /** Runs it all the same */
  go: () => void
}

interface RunStore {
  run: RunView | null
  origin: RunOrigin | null
  isActive: boolean
  /** A start is on its way: main checks a mobile project first, which can take a moment */
  isStarting: boolean
  /** Where the start on its way was asked for */
  startingFrom: RunOrigin | null
  notReady: MobileNotReady | null
  dismissNotReady: () => void
  otherPhone: OtherPhoneRun | null
  dismissOtherPhone: () => void
  /** The question about the last run's missing packages is open; what it asks is in that run */
  askingPackages: boolean
  setAskingPackages: (v: boolean) => void
  /** The yes: installs what was asked about, then runs the same tests */
  installPackages: () => Promise<StartOutcome>
  /** Asks Overview to show the device settings, with the app file focused */
  deviceFocusRequested: boolean
  setDeviceFocusRequested: (v: boolean) => void
  freshLoginNext: boolean
  /** The run panel shows only its summary line; kept for the app session, never saved */
  resultsCollapsed: boolean
  setResultsCollapsed: (v: boolean) => void
  /** startedAt of the run Record hid; a later run has a new one and shows again */
  hiddenRunStartedAt: string | null
  hideCurrentRun: () => void
  setFreshLoginNext: (v: boolean) => void
  ingest: (e: RunEvent) => void
  restore: () => Promise<void>
  start: (
    scope: RunScope,
    origin: RunOrigin,
    opts?: { skipMobileCheck?: boolean; anyPhone?: boolean }
  ) => Promise<StartOutcome>
  /** Run now: runs the schedule's tests as a normal run; main reads the schedule itself */
  startSchedule: (name: string, origin: RunOrigin) => Promise<StartOutcome>
  cancel: () => Promise<void>
  /**
   * When a scheduled run of `projectPath` last wrote raider-results (main's watcher); the
   * Dashboard reloads on it as it does on run.finished. `at` only grows, so each one is new.
   */
  scheduledRunAt: { projectPath: string; at: number } | null
  scheduledRunFinished: (projectPath: string) => void
}

type StartOutcome = 'started' | 'asked' | 'busy' | 'error'

// Run now's gem codes, as the Schedules panel shows them
const SCHEDULE_ERRORS: Record<string, string> = {
  needs42: 'schedules.errors.needs42',
  rubyCantRun: 'schedules.errors.rubyCantRun',
  packagesMissing: 'schedules.errors.packagesMissing',
  ruby: 'schedules.noRuby',
  runningWriteFailed: 'schedules.errors.runningWrite'
}

/** The toast for a refused start, and whether it was busy (another run going). */
function refusal(result: { error: string; name?: string; message?: string }): {
  text: string
  busy: boolean
} {
  if (result.error === 'busy') return { text: i18n.t('run.busy'), busy: true }
  if (result.error === 'recording') return { text: i18n.t('mobileRun.recording'), busy: true }
  if (result.error === 'packagesAsked') return { text: i18n.t('packages.askAgain'), busy: false }
  if (result.error === 'runningWriteFailed')
    return { text: i18n.t('schedules.errors.runningWrite'), busy: false }
  if (result.error === 'scheduleBusy') {
    // The copy names the scheduled run; without a valid name the plain busy line reads better
    const text = result.name
      ? i18n.t('schedules.errors.busy', { name: result.name })
      : i18n.t('run.busy')
    return { text, busy: true }
  }
  return { text: result.message ?? result.error, busy: false }
}

// The app uses a hash router, so setting the hash navigates without needing router access here
const navigateTo = (to: string): void => {
  window.location.hash = to
}

const isActiveRun = (run: RunView | null): boolean => run !== null && run.finished === null

type RunFields = {
  workers?: number
  quarantinedFails: boolean
  loginState?: 'off' | 'refresh'
}

/**
 * The page whose run panel shows a run that was started from `origin`: the Tests list has no
 * panel of its own, so Overview's does for it.
 */
export const panelRoute = (origin: RunOrigin | null | undefined): string | undefined =>
  origin?.route === '/overview/tests' ? '/overview' : origin?.route

export const useRunStore = create<RunStore>((set, get): RunStore => {
  /** Starts a run with the project's run settings; `send` makes the call. */
  const launch = async (
    origin: RunOrigin,
    scope: RunScope,
    send: (
      rubyCommand: string,
      fields: RunFields
    ) => Promise<StartRunResult | (GemCliError & { name?: string })>
  ): Promise<StartOutcome> => {
    // Main would refuse a second one, and its answer would end the first one's waiting
    if (get().isStarting) return 'busy'
    const rubyCommand = useRubyStore.getState().rubyCommand
    const { projectPath } = useProjectStore.getState()
    if (!rubyCommand || !projectPath) {
      toast.error(i18n.t('recorder.noRuby'))
      return 'error'
    }
    set({ isStarting: true, startingFrom: origin, notReady: null })
    try {
      const settings = loadRunSettings(projectPath)
      const defaults = await window.api.getRunDefaults()
      const loginState = loginStateFor(settings, get().freshLoginNext)
      const result = await send(rubyCommand, {
        workers: workersFor(settings, defaults, scope),
        quarantinedFails: settings.quarantinedFails,
        ...(loginState ? { loginState } : {})
      })
      if ('runId' in result) {
        set({ origin, freshLoginNext: false })
        return 'started'
      }
      if (result.error === 'mobileNotReady' && 'checks' in result) {
        // The answer is about a project that may no longer be open
        if (useProjectStore.getState().projectPath === projectPath) {
          const { checks, iphone } = result
          set({ notReady: { checks, scope, origin, ...(iphone && { iphone }) } })
        }
        return 'error'
      }
      if (result.error === 'mobileNotStarted' && 'reason' in result) {
        const { reason, devices = [] } = result
        const { iphone: problem } = result
        if (reason === 'iphone' && problem) {
          if (useProjectStore.getState().projectPath === projectPath) {
            const unsure = { reason, problem }
            set({ notReady: { checks: [], unsure, iphone: true, scope, origin } })
          }
        } else if (reason === 'otherPhone' || reason === 'anyPhone' || reason === 'unknownPhones') {
          if (useProjectStore.getState().projectPath === projectPath) {
            const unsure = reason === 'otherPhone' ? { reason, devices } : { reason }
            set({ notReady: { checks: [], unsure, scope, origin } })
          }
        } else if (reason !== 'cancelled') {
          toast.error(i18n.t(`mobileRun.notStarted.${reason}`))
        }
        return 'error'
      }
      const { text, busy } = refusal(result)
      toast.error(text)
      return busy ? 'busy' : 'error'
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return 'error'
    } finally {
      set({ isStarting: false, startingFrom: null })
    }
  }

  return {
    run: null,
    origin: null,
    isActive: false,
    isStarting: false,
    startingFrom: null,
    notReady: null,
    dismissNotReady: (): void => set({ notReady: null }),
    otherPhone: null,
    dismissOtherPhone: (): void => set({ otherPhone: null }),
    askingPackages: false,
    setAskingPackages: (v: boolean): void => set({ askingPackages: v }),
    installPackages: async (): Promise<StartOutcome> => {
      const { run, origin } = get()
      set({ askingPackages: false })
      const packages = run?.finished?.packages
      if (!run || !packages) return 'error'
      const from = origin ?? { route: '/overview', label: i18n.t('run.originProject') }
      return launch(from, run.scope, async () => window.api.installRunPackages(packages.id))
    },
    deviceFocusRequested: false,
    setDeviceFocusRequested: (v: boolean): void => set({ deviceFocusRequested: v }),
    freshLoginNext: false,
    resultsCollapsed: false,
    scheduledRunAt: null,
    scheduledRunFinished: (projectPath: string): void => {
      if (typeof projectPath !== 'string') return
      const previous = get().scheduledRunAt?.at ?? 0
      set({ scheduledRunAt: { projectPath, at: Math.max(Date.now(), previous + 1) } })
    },
    setResultsCollapsed: (v: boolean): void => set({ resultsCollapsed: v }),
    hiddenRunStartedAt: null,
    hideCurrentRun: (): void => set({ hiddenRunStartedAt: get().run?.startedAt ?? null }),
    setFreshLoginNext: (v: boolean): void => set({ freshLoginNext: v }),
    ingest: (e: RunEvent): void => {
      const run = reduceRun(get().run, e, useProjectStore.getState().projectPath ?? undefined)
      set({ run, isActive: isActiveRun(run) })
      if (e.type === 'run:started') set({ askingPackages: false })
      if (e.type === 'run:finished' && e.packages && run?.runId === e.runId) {
        // Not over another project: its own page says what is missing
        set({ askingPackages: run.projectPath === useProjectStore.getState().projectPath })
      }
      if (e.type === 'run:finished' && run && run.runId === e.runId) {
        notifyRunFinished(run, get().origin, navigateTo)
      }
    },
    restore: async (): Promise<void> => {
      try {
        const active = await window.api.getActiveRun()
        if (!active) return
        // The snapshot already holds any events that arrived while this was in flight
        const run = viewFromActiveRun(active)
        if (!run) return
        // The origin doesn't survive a reload, so the run goes back to the page that shows the project
        const origin = get().origin ?? { route: '/overview', label: i18n.t('run.originProject') }
        set({ run, origin, isActive: isActiveRun(run) })
      } catch (error) {
        console.error('Restoring the active run failed:', error)
      }
    },
    start: async (
      scope: RunScope,
      origin: RunOrigin,
      {
        skipMobileCheck = false,
        anyPhone = false
      }: { skipMobileCheck?: boolean; anyPhone?: boolean } = {}
    ): Promise<StartOutcome> => {
      const recorded = anyPhone || get().isStarting ? [] : recordedIn(scope)
      const other = recorded.length > 0 ? await onOtherPhone(recorded) : null
      if (other) {
        const go = (): void => {
          set({ otherPhone: null })
          void get().start(scope, origin, { skipMobileCheck, anyPhone: true })
        }
        set({ otherPhone: { ...other, scope, go } })
        return 'asked'
      }
      return launch(origin, scope, async (rubyCommand, fields) =>
        window.api.startRun({
          scope,
          rubyCommand,
          ...fields,
          ...(skipMobileCheck ? { skipMobileCheck } : {})
        })
      )
    },
    startSchedule: (name: string, origin: RunOrigin): Promise<StartOutcome> =>
      // Workers as for a whole-project run; main runs a one-file schedule serially
      launch(origin, { kind: 'all' }, async (rubyCommand, fields) => {
        const result = await window.api.runScheduleNow(rubyCommand, { name, ...fields })
        if ('runId' in result || result.error === 'busy' || result.error === 'scheduleBusy')
          return result
        const copy = SCHEDULE_ERRORS[result.error]
        const message = copy
          ? i18n.t(copy)
          : ('message' in result && result.message) || i18n.t('schedules.cliFailed')
        return { error: result.error, message }
      }),
    cancel: async (): Promise<void> => {
      const run = get().run
      if (!run || run.finished) return
      try {
        await window.api.cancelRun(run.runId)
      } catch (error) {
        console.error('Cancelling the run failed:', error)
      }
    }
  }
})

// Why a run didn't start belongs to one project, so it never outlives a switch
useProjectStore.subscribe(
  (state) => state.projectPath,
  () =>
    useRunStore.setState({
      notReady: null,
      otherPhone: null,
      askingPackages: false,
      deviceFocusRequested: false
    })
)

/**
 * Feeds run events (and scheduled runs that finished) into the store once, then restores a run
 * already in progress. Returns one function removing both subscriptions.
 */
export function subscribeRunEvents(): () => void {
  const offRun = window.api.onRunEvent((e) => useRunStore.getState().ingest(e))
  const offScheduled = window.api.onScheduledRunFinished((projectPath) =>
    useRunStore.getState().scheduledRunFinished(projectPath)
  )
  void useRunStore.getState().restore()
  return (): void => {
    offRun()
    offScheduled()
  }
}
