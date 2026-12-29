import { create } from 'zustand'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore } from '@foundation/Stores/runStore'
import type { MobileScreen } from '@shared/types/mobileScreen'
import type {
  AppiumSetupError,
  MobileCheck,
  MobileEvent,
  PrepareStep,
  StartRecordingError
} from '@shared/types/mobile'

/** Why a recording didn't start: what is missing on this computer, or what went wrong */
export type RecordingProblem = (
  | { checks: MobileCheck[] }
  | { error: Exclude<StartRecordingError, 'cancelled'> }
) & {
  /** Starts the same recording again; absent when it was only opened to pick an element */
  retry?: () => void
}

interface MobileStore {
  /** The last answer about what the open project needs on this computer */
  readiness: { projectPath: string; checks: MobileCheck[]; otherDevice?: true } | null
  /** Asks again. An answer that a later question or a project switch overtook is dropped. */
  refresh: (projectPath: string) => Promise<void>
  /** Whether the last answer is worth asking for again just because the window is back */
  isStale: () => boolean
  /** What main is doing before a run or a recording */
  preparing: { step: PrepareStep; device: string } | null
  /** Set while Appium is being set up; the setup goes on when the user changes pages */
  setup: { packages: number } | null
  setupError: AppiumSetupError | null
  setUpAppium: (projectPath: string) => Promise<void>
  /** After a reload: takes up a setup that is still going on */
  resumeSetup: () => void
  /** The phone's screen while recording */
  screen: MobileScreen | null
  /** Stays on the page of the test until the user closes it, tries again or leaves */
  recordingProblem: RecordingProblem | null
  ingest: (event: MobileEvent) => void
}

// The checks start a dozen programs, and people switch windows often
const FRESH_MS = 5000

let newest = 0
let answeredAt = -Infinity
let asking = 0

export const useMobileStore = create<MobileStore>((set, get): MobileStore => {
  const finishSetup = (error: AppiumSetupError | null): void => {
    set({ setup: null, setupError: error === 'cancelled' ? null : error })
    const { projectPath } = useProjectStore.getState()
    // Another project than the one that asked can be open by now
    if (projectPath && get().readiness?.projectPath === projectPath) {
      void get().refresh(projectPath)
    }
  }

  return {
    readiness: null,
    refresh: async (projectPath): Promise<void> => {
      const token = ++newest
      let checks: MobileCheck[] | null = null
      let otherDevice: true | undefined
      asking++
      try {
        const result = await window.api.checkMobileReady(projectPath)
        if ('checks' in result) ({ checks, otherDevice } = result)
      } catch (error) {
        console.error('Checking the mobile project failed:', error)
      } finally {
        asking--
        answeredAt = performance.now()
      }
      if (token !== newest || useProjectStore.getState().projectPath !== projectPath) return
      set({ readiness: checks && { projectPath, checks, ...(otherDevice && { otherDevice }) } })
      // The panel of a run that didn't start shows the same list
      const { notReady } = useRunStore.getState()
      if (checks && notReady && !notReady.unsure)
        useRunStore.setState({ notReady: { ...notReady, checks } })
      const problem = get().recordingProblem
      if (checks && problem && 'checks' in problem) {
        set({ recordingProblem: { ...problem, checks } })
      }
    },
    isStale: (): boolean => asking === 0 && performance.now() - answeredAt > FRESH_MS,
    preparing: null,
    setup: null,
    setupError: null,
    setUpAppium: async (projectPath): Promise<void> => {
      if (get().setup) return
      set({ setup: { packages: 0 }, setupError: null })
      try {
        const result = await window.api.setUpAppium(projectPath)
        finishSetup('error' in result ? result.error : null)
      } catch (error) {
        console.error('Setting up Appium failed:', error)
        finishSetup('failed')
      }
    },
    resumeSetup: (): void => {
      if (!get().setup) set({ setup: { packages: 0 } })
    },
    screen: null,
    recordingProblem: null,
    ingest: (event): void => {
      switch (event.type) {
        case 'prepare':
          set({ preparing: { step: event.step, device: event.device } })
          break
        case 'prepared':
          set({ preparing: null })
          break
        case 'screen':
          set({ screen: event.screen })
          break
        case 'setup':
          if (get().setup) set({ setup: { packages: event.packages } })
          break
        case 'setupFinished':
          // The page that asked has the answer already; this is for one that was reloaded
          if (get().setup) finishSetup('error' in event.result ? event.result.error : null)
      }
    }
  }
})

useProjectStore.subscribe(
  (state) => state.projectPath,
  () =>
    useMobileStore.setState({
      readiness: null,
      setupError: null,
      screen: null,
      recordingProblem: null
    })
)

export const subscribeMobileEvents = (): (() => void) =>
  window.api.onMobileEvent((event) => useMobileStore.getState().ingest(event))
