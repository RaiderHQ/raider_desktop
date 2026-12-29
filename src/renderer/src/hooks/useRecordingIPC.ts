import { useEffect } from 'react'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { activeProjectPath } from '@foundation/activeProject'
import useRunOutputStore from '@foundation/Stores/runOutputStore'
import type { Test } from '@foundation/Types/test'
import type { TraceStep } from '@foundation/Types/traceStep'
import type { MobileEvent, MobileOs } from '@shared/types/mobile'
import type { Step } from '@shared/types/step'
import { nameSecretStep } from '@shared/secretSteps'
import { isPendingAssertion } from '@shared/types/pendingAssertion'
import type { AssertionMessage, PendingAssertion } from '@shared/types/pendingAssertion'

interface RecordingIPCOptions {
  setAssertionInfo: (info: PendingAssertion | null) => void
}

/**
 * Set when Stop & save (or leaving) already saved the recording's trace, so main's
 * 'recording-stopped' doesn't save it again. Cleared when the next recording starts.
 */
let traceSaved = false
export const traceSavedOnStop = (): void => {
  traceSaved = true
}

export function useRecordingIPC({ setAssertionInfo }: RecordingIPCOptions): void {
  const { setRunOutput } = useRunOutputStore.getState()

  useEffect(() => {
    // The test the recording started on. Steps that arrive late, after another test was
    // opened, belong to the recorded test, never to the one open now
    let recordedTestId: string | null = null
    // Picking an element records nothing: what the page sends while picking is dropped
    const picking = (): boolean => useRecorderStore.getState().recordingTarget?.kind === 'pick'
    const forRecordedTest = (update: (test: Test) => Test): void =>
      useRecorderStore
        .getState()
        .updateActiveTest((prev) =>
          prev && (recordedTestId === null || prev.id === recordedTestId) ? update(prev) : prev
        )
    // A secret step is named here, once: later moves, inserts and deletes never renumber it
    const appendStep = (step: Step): void => {
      if (picking()) return
      forRecordedTest((prev) => ({
        ...prev,
        steps: [...prev.steps, nameSecretStep(step, prev.steps)]
      }))
    }

    const handleRecordingStarted = (loadedUrl: string, os?: MobileOs): void => {
      const {
        recordingTarget,
        setIsRecording,
        activeTest,
        setActiveTest,
        breakpointIndex,
        setBreakpointIndex,
        setIsReplayingToBreakpoint
      } = useRecorderStore.getState()
      // A recording the user left while it started: it is being stopped, and must not
      // replace the steps of the test open now
      if (!recordingTarget) return
      // Picking keeps the test as it is: its steps and pictures stay, and it isn't recording
      if (recordingTarget.kind === 'pick') return
      setIsRecording(true)
      recordedTestId = activeTest?.id ?? null
      traceSaved = false
      if (activeTest) {
        if (breakpointIndex !== null) {
          // Keep the pre-breakpoint steps; new recorded steps will append after them
          const keptSteps = activeTest.steps.slice(0, breakpointIndex + 1)
          setActiveTest({ ...activeTest, steps: keptSteps, trace: [] })
          setBreakpointIndex(null)
          // A phone runs those steps next, and nothing may be tapped until it is done
          if (!os) setIsReplayingToBreakpoint(false)
        } else {
          const id = crypto.randomUUID()
          const first: Step = os
            ? { id, kind: 'openApp', os }
            : { id, kind: 'navigate', url: loadedUrl }
          setActiveTest({ ...activeTest, steps: [first], trace: [] })
        }
      }
      setRunOutput('')
    }

    const handleReplayFailed = (errorMsg: string): void => {
      useRecorderStore.getState().setIsReplayingToBreakpoint(false)
      useRecorderStore.getState().setBreakpointIndex(null)
      // Error toast is shown by the caller in Recorder/index.tsx
      console.error('Replay failed:', errorMsg)
    }

    const handleRecordingStopped = async (): Promise<void> => {
      if (picking()) return
      const { activeTest, updateActiveTest } = useRecorderStore.getState()
      useRecorderStore.getState().setIsRecording(false)
      if (traceSaved) return
      if (activeTest?.trace?.length) {
        const projectPath = activeProjectPath()
        const result = await window.api.saveTrace(
          projectPath,
          activeTest.id,
          activeTest.trace,
          activeTest.steps.map((s) => s.id)
        )
        // A copy of the project has the same test ids, but not this trace
        if (result.success && activeProjectPath() === projectPath) {
          // Mark the test as it is now: steps can still arrive while the trace is saved
          updateActiveTest((live) =>
            live && live.id === activeTest.id ? { ...live, hasTrace: true } : live
          )
        }
      }
    }

    // Any end of a pick (the page picked, Esc, a new page) ends the check pick; the banner goes
    const handleRecorderPicked = (): void => {
      if (useRecorderStore.getState().assertPicking) {
        useRecorderStore.getState().setAssertPicking(false)
      }
    }

    const handleNewStep = (step: Step): void => {
      appendStep(step)
    }

    const handleNewTraceStep = (traceStep: TraceStep): void => {
      if (picking()) return
      forRecordedTest((prev) => ({ ...prev, trace: [...(prev.trace || []), traceStep] }))
    }

    // Complete steps are added directly; text checks first ask the user for the expected text
    const handleAddAssertion = (message: AssertionMessage): void => {
      if (picking()) return
      // A menu left open past Stop & save adds nothing
      if (!useRecorderStore.getState().isRecording) return
      if (isPendingAssertion(message)) {
        setAssertionInfo(message)
      } else {
        appendStep(message)
      }
    }

    // Swipes that only brought an element into view become one step to it. When the user has
    // deleted them, there is nothing to replace
    const handleMobileEvent = (event: MobileEvent): void => {
      if (event.type !== 'scrolledTo' || picking()) return
      const { swipes, step } = event
      forRecordedTest((prev) => {
        const at = prev.steps.findIndex(({ id }) => swipes.includes(id))
        if (at === -1) return prev
        const kept = prev.steps.filter(({ id }) => !swipes.includes(id))
        return { ...prev, steps: [...kept.slice(0, at), step, ...kept.slice(at)] }
      })
    }

    const mobileCleanup = window.api.onMobileEvent(handleMobileEvent)
    const startCleanup = window.api.onRecordingStarted(handleRecordingStarted)
    const stopCleanup = window.api.onRecordingStopped(handleRecordingStopped)
    const stepCleanup = window.api.onNewRecordedStep(handleNewStep)
    const assertionCleanup = window.api.onAddAssertionStep(handleAddAssertion)
    const traceCleanup = window.api.onNewTraceStep(handleNewTraceStep)
    const replayFailedCleanup = window.api.onReplayFailed(handleReplayFailed)
    const pickedCleanup = window.api.onRecorderPicked(handleRecorderPicked)

    return (): void => {
      mobileCleanup()
      pickedCleanup()
      startCleanup()
      stopCleanup()
      stepCleanup()
      assertionCleanup()
      traceCleanup()
      replayFailedCleanup()
    }
  }, [])
}
