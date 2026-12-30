import { createElement } from 'react'
import { fieldNote } from '@shared/fieldSecrecy'
import type { ReactNode } from 'react'
import { renderHook, act } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ipcSubscriptions } from './helpers/ipcSubscriptions'
import { useTestRecording } from '../src/renderer/src/hooks/useTestRecording'
import useRecorderStore from '@foundation/Stores/recorderStore'
import useProjectStore from '@foundation/Stores/projectStore'
import useRubyStore from '@foundation/Stores/rubyStore'
import useRunOutputStore from '@foundation/Stores/runOutputStore'
import { useRunStore } from '@foundation/Stores/runStore'
import { useMobileStore, type RecordingProblem } from '@foundation/Stores/mobileStore'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import { toRouteParam } from '@foundation/testKey'
import type { Test } from '@foundation/Types/test'
import type { ElementTarget } from '@shared/types/step'
import type { ProjectLayout } from '@shared/types/projectLayout'
import type { PickResult } from '@shared/types/pick'

vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string, options?: object) => string } => ({
    t: (key: string, options?: object): string =>
      options ? `${key} ${JSON.stringify(options)}` : key
  })
}))

const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn() })
)
vi.mock('react-hot-toast', () => ({ default: mockToast, toast: mockToast }))

const step = (id: string): Test['steps'][number] => ({
  id,
  kind: 'navigate',
  url: 'https://x.test'
})
const test1: Test = {
  id: 't1',
  name: 'Login works',
  url: 'https://x.test/login',
  steps: [step('a'), step('b'), step('c')],
  ownership: 'recorded'
}
const savedTests = [test1]

const listeners = new Map<string, (...args: unknown[]) => unknown>()
const emit = async (channel: string, ...args: unknown[]): Promise<void> => {
  await act(async () => {
    await listeners.get(channel)?.(...args)
  })
}

const api = {
  getTests: vi.fn(),
  saveRecording: vi.fn(),
  saveTrace: vi.fn(),
  loadUrlRequest: vi.fn(),
  startRecordingMain: vi.fn(),
  stopRecordingMain: vi.fn(),
  finishPhoneAction: vi.fn(),
  replayInWebview: vi.fn(),
  cancelReplay: vi.fn(),
  runTest: vi.fn(),
  prepareTestRun: vi.fn(),
  startRun: vi.fn(),
  // Main answers ok for a web project; the layout here is often not loaded yet
  getRunDefaults: vi.fn(),
  setActiveProject: vi.fn(),
  readDirectory: vi.fn(),
  listProjectTests: vi.fn(),
  setRecordingState: vi.fn(),
  setMenuRecording: vi.fn(),
  onFlushRecording: vi.fn(),
  flushRecordingDone: vi.fn(),
  setPickMode: vi.fn(),
  onRecorderPicked: vi.fn()
}

let flushRecording: (() => void) | null = null
let picked: ((result: PickResult) => void) | null = null
let location = ''

const wrapper = ({ children }: { children: ReactNode }): ReactNode =>
  createElement(
    MemoryRouter,
    {
      initialEntries: ['/overview/tests/x']
    },
    children
  )

const mountHook = async (): Promise<{
  result: { current: ReturnType<typeof useTestRecording> }
  unmount: () => void
}> => {
  const hook = renderHook(
    () => {
      location = useLocation().pathname
      return useTestRecording()
    },
    { wrapper }
  )
  // Let the hook's subscriptions settle
  await act(async () => {})
  return hook
}

const mount = async (): Promise<ReturnType<typeof useTestRecording>> =>
  (await mountHook()).result.current

/** Recording the open test, with its steps so far kept */
const recordingTest = async (rec: ReturnType<typeof useTestRecording>): Promise<void> => {
  await act(() => rec.start({ kind: 'test' }))
  act(() => useRecorderStore.getState().setBreakpointIndex(2))
  await emit('recording-started', 'https://x.test/login')
}

beforeEach(() => {
  vi.clearAllMocks()
  listeners.clear()
  api.getTests.mockResolvedValue(savedTests)
  api.saveRecording.mockResolvedValue({ success: true })
  api.loadUrlRequest.mockResolvedValue({ success: true })
  api.startRecordingMain.mockResolvedValue({
    success: true,
    url: 'https://x.test/login',
    preloadPath: '/preload.js'
  })
  api.replayInWebview.mockResolvedValue({ success: true })
  api.finishPhoneAction.mockResolvedValue([])
  api.cancelReplay.mockResolvedValue({ success: true })
  api.runTest.mockResolvedValue({ success: true, output: 'ok' })
  api.prepareTestRun.mockResolvedValue({ mode: 'legacy' })
  api.startRun.mockResolvedValue({ runId: 'r1' })
  api.getRunDefaults.mockResolvedValue({ recommendedWorkers: 2, maxWorkers: 8 })
  api.setActiveProject.mockResolvedValue({ success: true })
  api.readDirectory.mockResolvedValue([])
  api.saveTrace.mockResolvedValue({ success: true })
  api.listProjectTests.mockResolvedValue([])
  api.setPickMode.mockResolvedValue({ success: true })
  picked = null
  api.onRecorderPicked.mockImplementation((cb: (result: PickResult) => void) => {
    picked = cb
    return (): void => {
      picked = null
    }
  })
  flushRecording = null
  api.onFlushRecording.mockImplementation((cb: () => void) => {
    flushRecording = cb
    return (): void => {
      flushRecording = null
    }
  })
  // @ts-expect-error - Mocking window.api
  window.api = api
  // The pick tests drive onRecorderPicked themselves
  const subscriptions = ipcSubscriptions(listeners)
  delete subscriptions.onRecorderPicked
  Object.assign(window.api, subscriptions)
  // First: a change of project closes the open test
  useProjectStore.setState({ layout: null, projectPath: '/p' })
  useRecorderStore.getState().resetForProject()
  useRecorderStore.setState({ activeTestSaved: true, activeTest: test1 })
  useTestsListStore.setState({ rows: null })
  useRunStore.setState({ run: null, origin: null, isActive: false })
  useRubyStore.setState({ rubyCommand: '/usr/bin/ruby' })
  useRunOutputStore.setState({ runOutput: '', runFailed: false })
})

afterEach(() => vi.useRealTimers())

describe('recorderStore.openTest', () => {
  it('opens the row’s test with its steps and marks it as saved', async () => {
    useRecorderStore.setState({ activeTestSaved: false, activeTest: null })
    useRecorderStore.getState().setReadOnlyView({ file: 'spec/x_spec.rb', examples: [] } as never)
    await useRecorderStore
      .getState()
      .openTest({ name: 'Login works', testId: 't1', ownership: 'recorded', tags: [] })
    const s = useRecorderStore.getState()
    expect(s.activeTestSaved).toBe(true)
    expect(s.activeTest).toEqual(test1)
    expect(s.readOnlyView).toBeNull()
  })

  it('throws when the project has no such test', async () => {
    await expect(
      useRecorderStore
        .getState()
        .openTest({ name: 'Gone', testId: 'nope', ownership: 'recorded', tags: [] })
    ).rejects.toThrow()
  })
})

describe('useTestRecording', () => {
  it('start records the test from its URL and keeps the target', async () => {
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(api.loadUrlRequest).toHaveBeenCalledWith('https://x.test/login')
    expect(api.startRecordingMain).toHaveBeenCalled()
    expect(api.replayInWebview).not.toHaveBeenCalled()
    const s = useRecorderStore.getState()
    expect(s.recordingTarget).toEqual({ kind: 'test' })
    expect(s.recordingUrl).toBe('https://x.test/login')
    expect(s.preloadPath).toBe('/preload.js')
  })

  it('start for an example records into a fresh transient test', async () => {
    const rec = await mount()
    await act(() => rec.start({ kind: 'example', file: 'spec/a_spec.rb', exampleName: 'logs in' }))
    const s = useRecorderStore.getState()
    expect(s.activeTest).toMatchObject({ name: 'logs in', steps: [] })
    expect(s.activeTest?.id).not.toBe('t1')
    expect(s.recordingTarget).toEqual({
      kind: 'example',
      file: 'spec/a_spec.rb',
      exampleName: 'logs in'
    })
    expect(api.loadUrlRequest).toHaveBeenCalledWith('')
    // No saved test holds it: autosave and updates of saved tests must leave it alone
    expect(s.activeTestSaved).toBe(false)
    act(() => useRecorderStore.getState().setRecordingTarget(null))
  })

  describe('recording over a code example', () => {
    const click = {
      id: 'c1',
      kind: 'click' as const,
      element: { strategy: 'css' as const, value: '#go' }
    }
    const recordExample = async (rec: ReturnType<typeof useTestRecording>): Promise<void> => {
      await act(() =>
        rec.start({ kind: 'example', file: 'spec/a_spec.rb', exampleName: 'logs in' })
      )
      await emit('recording-started', 'https://x.test/base')
    }

    beforeEach(() => {
      Object.assign(api, { recordOverExample: vi.fn().mockResolvedValue({ success: true }) })
    })

    it('a stop with only the start page leaves the example alone', async () => {
      const rec = await mount()
      await recordExample(rec)
      await act(() => rec.stop())
      expect(
        (api as unknown as { recordOverExample: ReturnType<typeof vi.fn> }).recordOverExample
      ).not.toHaveBeenCalled()
      expect(api.saveRecording).not.toHaveBeenCalled()
    })

    it('is never autosaved, even after the tests are updated', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const rec = await mount()
      await recordExample(rec)
      const recordingId = useRecorderStore.getState().activeTest?.id
      await emit('tests-updated', savedTests)
      // The update must not swap the recording for a saved test
      expect(useRecorderStore.getState().activeTest?.id).toBe(recordingId)
      act(() =>
        useRecorderStore
          .getState()
          .updateActiveTest((p) => (p ? { ...p, steps: [...p.steps, click] } : p))
      )
      expect(useRecorderStore.getState().activeTest?.steps).toContainEqual(click)
      await act(async () => {
        vi.advanceTimersByTime(1000)
      })
      expect(api.saveRecording).not.toHaveBeenCalled()
      act(() => useRecorderStore.getState().setRecordingTarget(null))
    })

    it('a flush from main when the file refuses it saves the steps as a new test', async () => {
      ;(
        api as unknown as { recordOverExample: ReturnType<typeof vi.fn> }
      ).recordOverExample.mockResolvedValue({ success: false, error: 'notUnique', count: 2 })
      const rec = await mount()
      await recordExample(rec)
      act(() =>
        useRecorderStore
          .getState()
          .updateActiveTest((p) => (p ? { ...p, steps: [...p.steps, click] } : p))
      )
      await act(async () => {
        flushRecording?.()
      })
      await vi.waitFor(() => expect(api.flushRecordingDone).toHaveBeenCalled())
      expect(api.saveRecording).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ name: 'logs in', steps: expect.arrayContaining([click]) })
      )
    })
  })

  it('start does nothing when the project cannot be recorded', async () => {
    useProjectStore.setState({ layout: { recordable: false } as never })
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(api.startRecordingMain).not.toHaveBeenCalled()
    expect(useRecorderStore.getState().recordingTarget).toBeNull()
  })

  it('start says only http and https websites can be recorded when main refuses the URL', async () => {
    api.startRecordingMain.mockResolvedValue({
      success: false,
      url: '',
      preloadPath: '',
      reason: 'unsupportedUrl'
    })
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(mockToast.error).toHaveBeenCalledWith('recorder.unsupportedUrl')
    expect(useRecorderStore.getState().recordingTarget).toBeNull()
    expect(useRecorderStore.getState().recordingUrl).toBeNull()
  })

  it('start says so and forgets the target when there is no start URL', async () => {
    api.startRecordingMain.mockResolvedValue({ success: false, url: '', preloadPath: '' })
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(mockToast.error).toHaveBeenCalledWith('recorder.noStartUrl')
    expect(useRecorderStore.getState().recordingTarget).toBeNull()
    expect(useRecorderStore.getState().recordingUrl).toBeNull()
  })

  it('continueRecording replays every step, then keeps them when recording starts', async () => {
    vi.useFakeTimers()
    const rec = await mount()
    let done: Promise<void> = Promise.resolve()
    act(() => {
      done = rec.continueRecording({ kind: 'test' })
    })
    expect(useRecorderStore.getState().breakpointIndex).toBe(2)
    expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
      await done
    })
    expect(api.replayInWebview).toHaveBeenCalledWith(test1.steps)
    expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(false)
    expect(useRecorderStore.getState().recordingTarget).toEqual({ kind: 'test' })
    await emit('recording-started', 'https://x.test/login')
    expect(useRecorderStore.getState().activeTest?.steps).toEqual(test1.steps)
    expect(useRecorderStore.getState().isRecording).toBe(true)
  })

  it('stop for a test closes the browser and saves the test to the project', async () => {
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    await emit('recording-started', 'https://x.test/login')
    await emit('new-recorded-step', step('n'))
    api.saveRecording.mockClear()
    await act(() => rec.stop())
    expect(api.stopRecordingMain).toHaveBeenCalled()
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: 't1', steps: [expect.anything(), step('n')] })
    )
    const s = useRecorderStore.getState()
    expect(s.recordingTarget).toBeNull()
    expect(s.recordingUrl).toBeNull()
    expect(s.preloadPath).toBeNull()
  })

  it('names each recorded secret step once, with the lowest free variable', async () => {
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    await emit('recording-started', 'https://x.test/login')
    const pw = { strategy: 'id' as const, value: 'pw' }
    // A hand-edited secret still reads RAIDER_SECRET_1, so the next one must not
    act(() =>
      useRecorderStore.getState().updateActiveTest((p) =>
        p
          ? {
              ...p,
              steps: [
                ...p.steps,
                { id: 'e', kind: 'custom', code: "x.send_keys(ENV.fetch('RAIDER_SECRET_1'))" }
              ]
            }
          : p
      )
    )
    await emit('new-recorded-step', { id: 's', kind: 'type', element: pw, text: '', secret: true })
    expect(useRecorderStore.getState().activeTest?.steps.at(-1)).toEqual({
      id: 's',
      kind: 'type',
      element: pw,
      text: '',
      secret: true,
      secretName: 'RAIDER_SECRET_2'
    })
  })

  it('stop with no target only closes the browser', async () => {
    const rec = await mount()
    api.saveRecording.mockClear()
    await act(() => rec.stop())
    expect(api.stopRecordingMain).toHaveBeenCalled()
    expect(api.saveRecording).not.toHaveBeenCalled()
  })

  describe('a new test (draft)', () => {
    const recordingDraft = async (rec: ReturnType<typeof useTestRecording>): Promise<void> => {
      act(() => useRecorderStore.getState().startDraft('Add to cart', 'https://x.test'))
      await act(() => rec.start({ kind: 'draft' }))
      await emit('recording-started', 'https://x.test/login')
    }

    it('stop saves a recorded draft into the project once, then forgets the draft', async () => {
      const rec = await mount()
      await recordingDraft(rec)
      await emit('new-recorded-step', step('c'))
      const id = useRecorderStore.getState().draftTest!.id

      await act(() => rec.stop())

      expect(api.saveRecording).toHaveBeenCalledTimes(1)
      expect(api.saveRecording).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ id, name: 'Add to cart', url: 'https://x.test' })
      )
      expect(useRecorderStore.getState().draftTest).toBeNull()
      expect(location).toBe(`/overview/tests/${toRouteParam(`id:${id}`)}`)
    })

    it('stop drops a draft with only its start page and goes back to the list', async () => {
      const rec = await mount()
      await recordingDraft(rec)

      await act(() => rec.stop())

      expect(api.saveRecording).not.toHaveBeenCalled()
      expect(api.saveTrace).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().draftTest).toBeNull()
      expect(location).toBe('/overview/tests')
      expect(mockToast).toHaveBeenCalledWith('testPage.nothingRecorded')
    })

    it('leave drops an empty draft without navigating', async () => {
      const rec = await mount()
      await recordingDraft(rec)

      await act(() => rec.leave())

      expect(api.saveRecording).not.toHaveBeenCalled()
      expect(location).toBe('/overview/tests/x')
      expect(mockToast).not.toHaveBeenCalled()
    })

    it('is never autosaved, even with a saved test marked open', async () => {
      const rec = await mount()
      await recordingDraft(rec)
      await emit('new-recorded-step', step('c'))
      vi.useFakeTimers()
      try {
        act(() => {
          // Recording failed to save, say: the draft is open, not recording, with the saved flag set
          useRecorderStore.setState({ recordingTarget: null, isRecording: false })
          useRecorderStore.getState().setActiveTestSaved(true)
          useRecorderStore
            .getState()
            .updateActiveTest((p) => (p ? { ...p, name: 'Add to basket' } : p))
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000)
        })
        expect(api.saveRecording).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('opening a test does not autosave it; editing it does', async () => {
    await mount()
    vi.useFakeTimers()
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(api.saveRecording).not.toHaveBeenCalled()
      act(() =>
        useRecorderStore.getState().updateActiveTest((p) => (p ? { ...p, url: 'https://y' } : p))
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500)
      })
      expect(api.saveRecording).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ id: 't1' })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancelReplay ends the replay and the recording', async () => {
    const rec = await mount()
    act(() => {
      useRecorderStore.setState({ isReplayingToBreakpoint: true, breakpointIndex: 1 })
      useRecorderStore.getState().setRecordingTarget({ kind: 'test' })
      useRecorderStore.getState().setRecordingBrowser({ url: 'u', preloadPath: 'p' })
    })
    await act(() => rec.cancelReplay())
    expect(api.cancelReplay).toHaveBeenCalled()
    expect(api.stopRecordingMain).toHaveBeenCalled()
    const s = useRecorderStore.getState()
    expect(s.isReplayingToBreakpoint).toBe(false)
    expect(s.breakpointIndex).toBeNull()
    expect(s.recordingUrl).toBeNull()
    expect(s.recordingTarget).toBeNull()
  })

  describe('run', () => {
    const scopeSent = (): unknown => api.startRun.mock.calls[0][0].scope

    it('runs a recorded test in legacy mode with its current steps', async () => {
      const rec = await mount()
      await act(() => rec.run())
      expect(api.prepareTestRun).toHaveBeenCalledWith('/p', 't1', test1)
      expect(api.runTest).toHaveBeenCalledWith('t1', '/p', '/usr/bin/ruby', test1)
      expect(useRunOutputStore.getState().runOutput).toBe('ok')
      expect(api.startRun).not.toHaveBeenCalled()
    })

    it('shows main\'s refusal as the run result', async () => {
      api.runTest.mockResolvedValue({
        success: false,
        output: 'Mobile projects are not supported in this version.'
      })
      const rec = await mount()
      await act(() => rec.run())
      expect(useRunOutputStore.getState().runOutput).toBe(
        'Mobile projects are not supported in this version.'
      )
      expect(useRunOutputStore.getState().runFailed).toBe(true)
    })

    it('runs a recorded test in files mode live, from the current page', async () => {
      api.prepareTestRun.mockResolvedValue({ mode: 'files', file: 'spec/login_works_spec.rb' })
      const rec = await mount()
      await act(() => rec.run())
      expect(api.prepareTestRun).toHaveBeenCalledWith('/p', 't1', test1)
      expect(scopeSent()).toEqual({ kind: 'files', files: ['spec/login_works_spec.rb'] })
      expect(useRunStore.getState().origin).toEqual({ route: location, label: 'Login works' })
      expect(location).toBe('/overview/tests/x')
      expect(api.runTest).not.toHaveBeenCalled()
    })

    it('toasts why a recorded test could not be prepared', async () => {
      api.prepareTestRun.mockResolvedValue({ error: 'no file' })
      const rec = await mount()
      await act(() => rec.run())
      expect(mockToast.error).toHaveBeenCalledWith('no file')
      expect(api.startRun).not.toHaveBeenCalled()
      expect(api.runTest).not.toHaveBeenCalled()
    })

    it('runs a test edited in code live from its file', async () => {
      const edited: Test = { ...test1, ownership: 'codeOwnedWasRecorded', file: 'spec/a_spec.rb' }
      api.getTests.mockResolvedValue([edited])
      useRecorderStore.setState({ activeTest: edited })
      const rec = await mount()
      await act(() => rec.run())
      expect(scopeSent()).toEqual({ kind: 'files', files: ['spec/a_spec.rb'] })
      expect(useRunStore.getState().origin).toEqual({ route: location, label: 'Login works' })
      expect(api.prepareTestRun).not.toHaveBeenCalled()
    })
  })

  it('autosaves a recorded test 500 ms after it changes', async () => {
    vi.useFakeTimers()
    await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    api.saveRecording.mockClear()
    act(() =>
      useRecorderStore.getState().updateActiveTest((p) => (p ? { ...p, url: 'https://y' } : p))
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(api.saveRecording).toHaveBeenCalledTimes(1)
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ url: 'https://y' })
    )
  })

  it('stop says where the test was saved, refreshes the list and opens the test', async () => {
    api.saveRecording.mockResolvedValue({
      success: true,
      test: { ...test1, file: 'spec/login_works_spec.rb' }
    })
    api.listProjectTests.mockResolvedValue([
      { name: 'Login works', file: 'spec/login_works_spec.rb', testId: 't1', ownership: 'recorded' }
    ])
    const rec = await mount()
    await recordingTest(rec)
    await act(() => rec.stop())
    expect(mockToast.success).toHaveBeenCalledWith(
      `tests.saved ${JSON.stringify({ name: 'Login works', file: 'spec/login_works_spec.rb' })}`
    )
    expect(useTestsListStore.getState().rows).toEqual([
      expect.objectContaining({ testId: 't1', file: 'spec/login_works_spec.rb' })
    ])
    expect(location).toBe(`/overview/tests/${toRouteParam('id:t1')}`)
    expect(useRecorderStore.getState().isRecording).toBe(false)
  })

  it('stop says the recording was not saved when the test was changed in code', async () => {
    api.saveRecording.mockResolvedValue({ success: false, error: 'codeOwned' })
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-recorded-step', step('n'))
    await act(() => rec.stop())
    expect(mockToast.success).not.toHaveBeenCalled()
    expect(mockToast.error).toHaveBeenCalledWith('tests.saveRefusedCodeOwned')
    // The steps stay on screen
    expect(useRecorderStore.getState().activeTest?.steps).toEqual([...test1.steps, step('n')])
    expect(location).toBe('/overview/tests/x')
    expect(useRecorderStore.getState().activeTest?.ownership).toBe('codeOwnedWasRecorded')
  })

  it('stop says it saved when the project keeps no test files', async () => {
    api.saveRecording.mockResolvedValue({ success: true })
    const rec = await mount()
    await recordingTest(rec)
    await act(() => rec.stop())
    expect(mockToast.success).toHaveBeenCalledWith(
      `tests.savedNoFile ${JSON.stringify({ name: 'Login works' })}`
    )
    expect(location).toBe(`/overview/tests/${toRouteParam('id:t1')}`)
  })

  it('stop saves the trace once, even when main reports the stop afterwards', async () => {
    const traceStep = { id: 'tr1', command: 'click', timestamp: 1, url: 'https://x.test' }
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-trace-step', traceStep)
    const stepIds = useRecorderStore.getState().activeTest!.steps.map((s) => s.id)
    expect(stepIds.length).toBeGreaterThan(0)
    await act(() => rec.stop())
    await emit('recording-stopped')
    expect(api.saveTrace).toHaveBeenCalledTimes(1)
    expect(api.saveTrace).toHaveBeenCalledWith('/p', 't1', [traceStep], stepIds)
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: 't1' })
    )
    // The test first: the trace save may delete pictures of steps the file no longer has
    expect(api.saveRecording.mock.invocationCallOrder[0]).toBeLessThan(
      api.saveTrace.mock.invocationCallOrder[0]
    )
    expect(useRecorderStore.getState().activeTest?.hasTrace).toBe(true)
  })

  it.each([
    [
      'refused',
      (): void => void api.saveRecording.mockResolvedValue({ success: false, error: 'codeOwned' })
    ],
    ['failing', (): void => void api.saveRecording.mockRejectedValue(new Error('disk'))]
  ])('a %s save of the test leaves its trace and pictures alone', async (_name, failSave) => {
    const traceStep = { id: 'tr1', command: 'click', timestamp: 1, url: 'https://x.test' }
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-trace-step', traceStep)
    failSave()
    await act(() => rec.stop())
    await emit('recording-stopped')
    expect(api.saveRecording).toHaveBeenCalled()
    expect(api.saveTrace).not.toHaveBeenCalled()
  })

  it('names the project of the test in its trace save, even when another opens meanwhile', async () => {
    const traceStep = { id: 'tr1', command: 'click', timestamp: 1, url: 'https://x.test' }
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-trace-step', traceStep)
    const save = api.saveRecording.getMockImplementation()
    api.saveRecording.mockImplementationOnce(async (...args: unknown[]) => {
      useProjectStore.setState({ projectPath: '/other' })
      return save?.(...args)
    })
    await act(() => rec.stop())
    expect(api.saveTrace).toHaveBeenCalledWith('/p', 't1', [traceStep], expect.any(Array))
  })

  it("a stop that saves nothing leaves the trace to main's recording-stopped", async () => {
    const traceStep = { id: 'tr1', command: 'click', timestamp: 1, url: 'https://x.test' }
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-trace-step', traceStep)
    // The target is gone (e.g. replay cancelled): only the old path saves the trace
    act(() => useRecorderStore.getState().setRecordingTarget(null))
    await act(() => rec.stop())
    await emit('recording-stopped')
    expect(api.saveTrace).toHaveBeenCalledTimes(1)
  })

  it('steps that arrive after another test was opened never reach it', async () => {
    const other: Test = { id: 't2', name: 'Other', url: '', steps: [], ownership: 'recorded' }
    const rec = await mount()
    await recordingTest(rec)
    await act(() => rec.leave())
    act(() => useRecorderStore.getState().setActiveTest(other))
    await emit('new-recorded-step', step('late'))
    await emit('new-trace-step', { id: 'tr' })
    expect(useRecorderStore.getState().activeTest).toEqual(other)
  })

  it('tells the menu only whether a recording is running', async () => {
    const rec = await mount()
    expect(api.setMenuRecording).toHaveBeenLastCalledWith(false)
    await recordingTest(rec)
    expect(api.setMenuRecording).toHaveBeenLastCalledWith(true)
    await act(() => rec.stop())
    expect(api.setMenuRecording).toHaveBeenLastCalledWith(false)
  })

  it('tells main whether it is recording', async () => {
    const rec = await mount()
    expect(api.setRecordingState).toHaveBeenLastCalledWith(false)
    await recordingTest(rec)
    expect(api.setRecordingState).toHaveBeenLastCalledWith(true)
    await act(() => rec.stop())
    expect(api.setRecordingState).toHaveBeenLastCalledWith(false)
  })

  it('a flush from main saves the recording, then answers', async () => {
    const rec = await mount()
    await recordingTest(rec)
    await emit('new-recorded-step', step('n'))
    api.saveRecording.mockClear()
    await act(async () => {
      flushRecording?.()
    })
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ steps: [...test1.steps, step('n')] })
    )
    expect(api.flushRecordingDone).toHaveBeenCalledTimes(1)
  })

  it('a flush with nothing recording only answers', async () => {
    await mount()
    api.saveRecording.mockClear()
    await act(async () => {
      flushRecording?.()
    })
    expect(api.saveRecording).not.toHaveBeenCalled()
    expect(api.flushRecordingDone).toHaveBeenCalledTimes(1)
  })

  it('unmounting while recording saves the recording and tells main it stopped', async () => {
    const { result, unmount } = await mountHook()
    await recordingTest(result.current)
    api.saveRecording.mockClear()
    unmount()
    expect(api.stopRecordingMain).toHaveBeenCalled()
    await act(async () => {})
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: 't1' })
    )
    expect(api.setRecordingState).toHaveBeenLastCalledWith(false)
  })

  it('leaving a recording the file refuses says it was not saved, not that the steps are here', async () => {
    const { result, unmount } = await mountHook()
    await recordingTest(result.current)
    api.saveRecording.mockResolvedValue({ success: false, error: 'codeOwned' })
    unmount()
    await act(async () => {})
    expect(mockToast.error).toHaveBeenCalledWith('tests.saveRefusedCodeOwnedOnLeave')
    expect(mockToast.error).not.toHaveBeenCalledWith('tests.saveRefusedCodeOwned')
  })

  describe('leaving while the recording is starting', () => {
    const test2: Test = { ...test1, id: 't2', name: 'Other', steps: [step('x'), step('y')] }

    /** Holds the page load until the user has left for test2 */
    const leaveDuringPageLoad = async (
      rec: ReturnType<typeof useTestRecording>,
      begin: () => Promise<void>
    ): Promise<void> => {
      let release: () => void = () => {}
      api.loadUrlRequest.mockImplementationOnce(
        () => new Promise((resolve) => (release = (): void => resolve({ success: true })))
      )
      let started: Promise<void> = Promise.resolve()
      act(() => {
        started = begin()
      })
      await act(async () => {
        await rec.leave()
        useRecorderStore.setState({ activeTest: test2 })
      })
      await act(async () => {
        release()
        await started
      })
    }

    it('during the page load: nothing starts', async () => {
      const rec = await mount()
      await leaveDuringPageLoad(rec, () => rec.start({ kind: 'test' }))
      expect(api.startRecordingMain).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().recordingTarget).toBeNull()
      expect(useRecorderStore.getState().recordingUrl).toBeNull()
    })

    it('while main starts it: the recorder is stopped and the open test is left alone', async () => {
      const rec = await mount()
      let release: () => void = () => {}
      api.startRecordingMain.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = (): void =>
              resolve({ success: true, url: 'https://x.test/login', preloadPath: '/preload.js' })
          })
      )
      let started: Promise<void> = Promise.resolve()
      await act(async () => {
        started = rec.start({ kind: 'test' })
      })
      expect(api.startRecordingMain).toHaveBeenCalled()
      await act(async () => {
        await rec.leave()
        useRecorderStore.setState({ activeTest: test2 })
      })
      api.stopRecordingMain.mockClear()
      // Main says it started, then answers
      await emit('recording-started', 'https://x.test/login')
      await act(async () => {
        release()
        await started
      })
      expect(api.stopRecordingMain).toHaveBeenCalledTimes(1)
      const s = useRecorderStore.getState()
      expect(s.isRecording).toBe(false)
      expect(s.recordingTarget).toBeNull()
      expect(s.recordingUrl).toBeNull()
      expect(s.activeTest?.steps).toEqual(test2.steps)
    })

    it('Record from here: no replay runs once left', async () => {
      const rec = await mount()
      await leaveDuringPageLoad(rec, () => rec.recordFromHere(1, { kind: 'test' }))
      expect(api.startRecordingMain).not.toHaveBeenCalled()
      expect(api.replayInWebview).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(false)
    })
  })

  describe('leaving with an example recording the file refused', () => {
    const unsaved = { reason: 'error' as const, exampleName: 'logs in', testId: 't1' }

    it('keeps the steps when saving them as a new test fails, and says so', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      api.saveRecording.mockRejectedValue(new Error('disk full'))
      const { unmount } = await mountHook()
      act(() => useRecorderStore.setState({ activeTestSaved: false, unsavedExample: unsaved }))
      unmount()
      await act(async () => {})
      expect(api.saveRecording).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ id: 't1' })
      )
      expect(mockToast.error).toHaveBeenCalledWith('recorder.saveFailed', { id: 'save-failed' })
      expect(useRecorderStore.getState().unsavedExample).toEqual(unsaved)
      error.mockRestore()
    })

    it('forgets them once saved, and saves them once when asked twice', async () => {
      const { unmount } = await mountHook()
      act(() => useRecorderStore.setState({ activeTestSaved: false, unsavedExample: unsaved }))
      await act(async () => {
        flushRecording?.()
        unmount()
      })
      await act(async () => {})
      expect(api.saveRecording).toHaveBeenCalledTimes(1)
      expect(useRecorderStore.getState().unsavedExample).toBeNull()
    })
  })

  describe("re-picking a step's element", () => {
    const button = (id: string, value: string): Test['steps'][number] => ({
      id,
      kind: 'click',
      element: { strategy: 'css', value, label: value }
    })
    const picks: Test = {
      ...test1,
      steps: [step('a'), button('b', '#next'), button('c', '#save'), button('d', '#done')]
    }
    const E: ElementTarget = { strategy: 'testid', value: 'save-button', label: 'Save' }

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      useRecorderStore.setState({
        activeTest: picks,
        activeTestSaved: true
      })
      api.getTests.mockResolvedValue([picks])
    })

    /** Starts re-picking step `index`, up to the point the user is asked to click */
    const pickUpTo = async (
      rec: ReturnType<typeof useTestRecording>,
      index: number,
      corrected?: Test['steps'][number]
    ): Promise<{ outcome: Promise<unknown> }> => {
      let outcome: Promise<unknown> = Promise.resolve()
      act(() => {
        outcome = rec.rePick(index, corrected)
      })
      // A failure is checked by the test, not reported as unhandled while timers run
      outcome.catch(() => {})
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600)
      })
      // Wrapped: an async function would wait for the promise it returns
      return { outcome }
    }

    it('replays the steps before it, then picks; only the element changes, and it saves', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      expect(api.loadUrlRequest).toHaveBeenCalledWith('https://x.test/login')
      expect(api.replayInWebview).toHaveBeenCalledWith(picks.steps.slice(0, 2))
      expect(api.setPickMode).toHaveBeenCalledWith(true)
      expect(useRecorderStore.getState().recordingTarget).toEqual({ kind: 'pick', stepId: 'c' })
      expect(useRecorderStore.getState().pickingStep).toBe(3)
      await act(async () => {
        picked?.({ element: E })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'picked' })
      const saved = api.saveRecording.mock.calls[0][1] as Test
      expect(api.saveRecording).toHaveBeenCalledWith(expect.any(String), saved)
      expect(saved.steps[2].element).toBe(E)
      expect(saved.steps).toEqual(picks.steps.map((s, i) => (i === 2 ? { ...s, element: E } : s)))
      const s = useRecorderStore.getState()
      expect(s.recordingTarget).toBeNull()
      expect(s.pickingStep).toBeNull()
      expect(s.recordingUrl).toBeNull()
      expect(api.setPickMode).toHaveBeenLastCalledWith(false)
      expect(api.stopRecordingMain).toHaveBeenCalled()
    })

    it('takes a corrected value along with the new element', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const corrected = { ...picks.steps[2], id: 'c', note: 'new' } as Test['steps'][number]
      const { outcome } = await pickUpTo(rec, 2, corrected)
      await act(async () => {
        picked?.({ element: E })
        await outcome
      })
      const saved = api.saveRecording.mock.calls[0][1] as Test
      expect(saved.steps[2]).toEqual({ ...corrected, element: E })
    })

    it.each([
      ['Pending', 'the text'],
      ['Done', 'the position']
    ])('a text check that expects %s is found by %s', async (expected, by) => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const corrected = {
        id: 'c',
        kind: 'assert',
        check: 'textEquals',
        expected
      } as Test['steps'][number]
      const locator = { by: 'text', text: 'Pending' } as const
      const element: ElementTarget = { strategy: 'xpath', value: '//p', locator }
      const plain: ElementTarget = { strategy: 'css', value: 'p' }
      const { outcome } = await pickUpTo(rec, 2, corrected)
      await act(async () => {
        picked?.({ element, plain })
        await outcome
      })
      const saved = api.saveRecording.mock.calls[0][1] as Test
      expect(saved.steps[2]).toEqual({
        ...corrected,
        element: by === 'the text' ? element : plain
      })
    })

    it.each([
      [false, true],
      [undefined, false]
    ])('a value check knows whether its new field is a password (%s)', async (secret, noted) => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const check = {
        id: 'c',
        kind: 'assert',
        check: 'valueEquals',
        expected: 'x',
        // About the field it had before
        plainField: fieldNote(E)
      } as Test['steps'][number]
      const { outcome } = await pickUpTo(rec, 2, check)
      await act(async () => {
        picked?.({ element: E, secret })
        await outcome
      })
      const saved = api.saveRecording.mock.calls[0][1] as Test
      expect(saved.steps[2]).toMatchObject({ element: E })
      expect((saved.steps[2] as { plainField?: string }).plainField).toBe(
        noted ? fieldNote(E) : undefined
      )
    })

    it('a check of what a field holds never moves to a password field', async () => {
      const check = { ...picks.steps[2], kind: 'assert', check: 'valueEquals', expected: 'x' }
      const steps = [...picks.steps.slice(0, 2), check] as Test['steps']
      useRecorderStore.setState({ activeTest: { ...picks, steps } })
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ element: E, secret: true })
        await vi.waitFor(() => expect(picked).toBeTruthy())
      })
      // Picking goes on, in the same recorder
      expect(mockToast.error).toHaveBeenCalledWith('failedStep.pickedPassword', expect.anything())
      expect(api.setPickMode.mock.calls).toEqual([[true], [true]])
      expect(api.stopRecordingMain).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().pickingStep).toBe(3)
      expect(api.saveRecording).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().activeTest?.steps).toEqual(steps)

      const other = { strategy: 'css', value: '#other' } as ElementTarget
      await act(async () => {
        picked?.({ element: other, secret: false })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'picked' })
      expect(useRecorderStore.getState().activeTest?.steps[2]).toMatchObject({ element: other })
    })

    it('asks a phone again for the element of a check, until the user cancels', async () => {
      useProjectStore.setState({ layout: { automation: 'appium' } as ProjectLayout })
      const check = { ...picks.steps[2], kind: 'assert', check: 'textEquals', expected: 'x' }
      const steps = [...picks.steps.slice(0, 2), check] as Test['steps']
      useRecorderStore.setState({ activeTest: { ...picks, steps } })
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      const seen: (number | null)[] = []
      const unsubscribe = useRecorderStore.subscribe(({ pickingStep }) => {
        if (seen.at(-1) !== pickingStep) seen.push(pickingStep)
      })
      await act(async () => {
        picked?.({ element: E, secret: true })
        await vi.waitFor(() => expect(picked).toBeTruthy())
      })
      unsubscribe()
      // By this Inspect forgets the element it has selected, as main does
      expect(seen).toEqual([null, 3])
      expect(api.setPickMode.mock.calls).toEqual([
        [true, 'repickText'],
        [true, 'repickText']
      ])
      await act(async () => {
        picked?.({ cancelled: true })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      expect(useRecorderStore.getState().activeTest?.steps).toEqual(steps)
    })

    it('nor to a field that shows its password, which the test types there', async () => {
      const check = { ...picks.steps[2], kind: 'assert', check: 'valueEquals', expected: 'x' }
      const typed = { id: 'p', kind: 'type', element: E, text: '', secret: true }
      const steps = [...picks.steps.slice(0, 2), check, typed] as Test['steps']
      useRecorderStore.setState({ activeTest: { ...picks, steps } })
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ element: E, secret: false })
        await vi.waitFor(() => expect(picked).toBeTruthy())
      })
      await act(async () => {
        picked?.({ cancelled: true })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      expect(useRecorderStore.getState().activeTest?.steps).toEqual(steps)
    })

    it('says which step the replay could not get past, and never picks', async () => {
      api.replayInWebview.mockResolvedValue({ success: false, failedStepId: 'b', error: 'x' })
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      await expect(outcome).resolves.toEqual({ kind: 'replayFailed', stepNumber: 2 })
      expect(api.setPickMode).not.toHaveBeenCalledWith(true)
      expect(api.stopRecordingMain).toHaveBeenCalled()
      expect(useRecorderStore.getState().recordingTarget).toBeNull()
    })

    it('a cancel leaves the steps as they were and saves nothing', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ cancelled: true })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600)
      })
      expect(useRecorderStore.getState().activeTest?.steps).toEqual(picks.steps)
      expect(api.saveRecording).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().recordingTarget).toBeNull()
    })

    it('says the page changed when it navigated while picking, and saves nothing', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ cancelled: true, reason: 'navigated' })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      expect(mockToast.error).toHaveBeenCalledWith('failedStep.pageChangedWhilePicking')
      expect(api.saveRecording).not.toHaveBeenCalled()
      const s = useRecorderStore.getState()
      expect(s.recordingTarget).toBeNull()
      expect(s.pickingStep).toBeNull()
      expect(api.stopRecordingMain).toHaveBeenCalled()
    })

    it('says nothing for a cancel the user made', async () => {
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ cancelled: true })
        await outcome
      })
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('leaving while picking cancels it and stops the recorder', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        await rec.leave()
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      expect(api.stopRecordingMain).toHaveBeenCalled()
      expect(api.saveRecording).not.toHaveBeenCalled()
      const s = useRecorderStore.getState()
      expect(s.recordingTarget).toBeNull()
      expect(s.pickingStep).toBeNull()
      expect(api.setPickMode).toHaveBeenLastCalledWith(false)
    })

    it('replays nothing for the first step', async () => {
      const first: Test = { ...picks, steps: picks.steps.slice(1) }
      useRecorderStore.setState({ activeTest: first })
      api.getTests.mockResolvedValue([first])
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 0)
      expect(api.replayInWebview).not.toHaveBeenCalled()
      expect(api.setPickMode).toHaveBeenCalledWith(true)
      expect(useRecorderStore.getState().pickingStep).toBe(1)
      await act(async () => {
        picked?.({ cancelled: true })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      const s = useRecorderStore.getState()
      expect(s.recordingTarget).toBeNull()
      expect(s.pickingStep).toBeNull()
      expect(api.stopRecordingMain).toHaveBeenCalled()
    })

    it('Cancel while the steps before it replay stops the replay, and never picks', async () => {
      let finishReplay: (r: { success: boolean; cancelled?: boolean }) => void = () => {}
      api.replayInWebview.mockImplementation(
        () => new Promise((resolve) => (finishReplay = resolve))
      )
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      expect(api.replayInWebview).toHaveBeenCalled()
      await act(() => rec.cancelPick())
      expect(api.cancelReplay).toHaveBeenCalled()
      expect(api.stopRecordingMain).toHaveBeenCalled()
      expect(useRecorderStore.getState().recordingTarget).toBeNull()
      await act(async () => {
        finishReplay({ success: false, cancelled: true })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'notStarted' })
      expect(api.setPickMode).not.toHaveBeenCalledWith(true)
      expect(useRecorderStore.getState().pickingStep).toBeNull()
    })

    it('Cancel while picking ends it without a change', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        await rec.cancelPick()
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      expect(api.setPickMode).toHaveBeenLastCalledWith(false)
      expect(useRecorderStore.getState().activeTest?.steps).toEqual(picks.steps)
      expect(api.saveRecording).not.toHaveBeenCalled()
    })

    it('refuses a step it cannot pick for, and never starts over another recording', async () => {
      const rec = await mount()
      // The first step is a visit: nothing to pick
      await expect(rec.rePick(0)).resolves.toEqual({ kind: 'notStarted' })
      act(() => useRecorderStore.getState().setRecordingTarget({ kind: 'test' }))
      await expect(rec.rePick(2)).resolves.toEqual({ kind: 'notStarted' })
      expect(api.loadUrlRequest).not.toHaveBeenCalled()
      expect(useRecorderStore.getState().recordingTarget).toEqual({ kind: 'test' })
      act(() => useRecorderStore.getState().setRecordingTarget(null))
    })

    it.each([
      ['the replay', (): void => void api.replayInWebview.mockRejectedValue(new Error('gone'))],
      ['turning picking on', (): void => void api.setPickMode.mockRejectedValue(new Error('gone'))]
    ])('closes the recorder when %s fails', async (_name, fail) => {
      fail()
      const rec = await mount()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        await outcome.catch(() => {})
      })
      await expect(outcome).rejects.toThrow('gone')
      const s = useRecorderStore.getState()
      expect(s.recordingTarget).toBeNull()
      expect(s.recordingUrl).toBeNull()
      expect(s.pickingStep).toBeNull()
      expect(api.stopRecordingMain).toHaveBeenCalled()
    })

    it('saves the picked element once: the autosave leaves it alone', async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ element: E })
        await outcome
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600)
      })
      expect(api.saveRecording).toHaveBeenCalledTimes(1)
    })

    it("does not retry a failed save behind the user's back", async () => {
      const rec = await mount()
      api.saveRecording.mockClear()
      api.saveRecording.mockResolvedValue({ success: false, error: 'boom' })
      const { outcome } = await pickUpTo(rec, 2)
      await act(async () => {
        picked?.({ element: E })
        await outcome
      })
      await expect(outcome).resolves.toEqual({ kind: 'cancelled' })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600)
      })
      expect(api.saveRecording).toHaveBeenCalledTimes(1)
    })
  })
})

describe('recording on a phone', () => {
  const phoneSteps: Test['steps'] = [
    { id: 'o', kind: 'openApp', os: 'ios' },
    { id: 'b', kind: 'swipe', os: 'ios', direction: 'up' }
  ]
  beforeEach(() => {
    useProjectStore.setState({
      layout: { automation: 'appium', recordable: true } as ProjectLayout
    })
    useRecorderStore.setState({ activeTest: { ...test1, steps: phoneSteps } })
    api.startRecordingMain.mockResolvedValue({ success: true, url: '', preloadPath: '', os: 'ios' })
  })

  it('has no address, and names the system of the steps that stay', async () => {
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(api.loadUrlRequest).not.toHaveBeenCalled()
    expect(api.startRecordingMain).toHaveBeenLastCalledWith()
    act(() => useRecorderStore.getState().setRecordingTarget(null))
    await act(() => rec.recordFromHere(1, { kind: 'test' }))
    expect(api.startRecordingMain).toHaveBeenLastCalledWith('ios')
    expect(api.replayInWebview).toHaveBeenCalledWith(phoneSteps)
  })

  it('lets nothing be tapped until the earlier steps ran, however late main says it started', async () => {
    let finish: (result: object) => void = () => undefined
    api.replayInWebview.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const rec = await mount()
    let done = Promise.resolve()
    await act(async () => void (done = rec.recordFromHere(1, { kind: 'test' })))
    await emit('recording-started', '', 'ios')
    expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(true)
    await act(async () => {
      finish({ success: true })
      await done
    })
    expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(false)
  })

  it('keeps the steps after that point when the replay is cancelled', async () => {
    api.replayInWebview.mockReturnValue(new Promise(() => {}))
    const { result } = await mountHook()
    await act(async () => void result.current.recordFromHere(0, { kind: 'test' }))
    await emit('recording-started', '', 'ios')
    expect(useRecorderStore.getState().activeTest?.steps).toHaveLength(1)
    await act(() => result.current.cancelReplay())
    expect(useRecorderStore.getState().activeTest?.steps).toEqual(phoneSteps)
  })

  describe('recording again after the phone was closed', () => {
    const recorded: Test['steps'] = [...phoneSteps, { id: 'n', kind: 'back' }]
    const closed = async (): Promise<Awaited<ReturnType<typeof mountHook>>> => {
      const hook = await mountHook()
      await act(() => hook.result.current.start({ kind: 'test' }))
      await emit('recording-started', '', 'ios')
      act(() =>
        useRecorderStore.getState().updateActiveTest((p) => p && { ...p, steps: recorded })
      )
      return hook
    }

    it('runs the steps so far and goes on after them', async () => {
      const { result } = await closed()
      api.replayInWebview.mockImplementation(async () => {
        await emit('recording-started', '', 'ios')
        return { success: true }
      })
      await act(() => result.current.recordAgain())
      expect(api.replayInWebview).toHaveBeenCalledWith(recorded)
      const { isRecording, recordingTarget, activeTest } = useRecorderStore.getState()
      expect({ isRecording, recordingTarget }).toEqual({
        isRecording: true,
        recordingTarget: { kind: 'test' }
      })
      expect(activeTest?.steps).toEqual(recorded)
      expect(result.current.isRecordingAgain).toBe(false)
    })

    it('can still save them when it does not start', async () => {
      const { result } = await closed()
      api.startRecordingMain.mockResolvedValue({
        success: false,
        url: '',
        preloadPath: '',
        phoneError: 'deviceFailed'
      })
      await act(() => result.current.recordAgain())
      expect(useMobileStore.getState().recordingProblem).toEqual({ error: 'deviceFailed' })
      expect(useRecorderStore.getState().isReplayingToBreakpoint).toBe(false)
      await act(() => result.current.stop())
      expect(api.saveRecording.mock.lastCall?.[1].steps).toEqual(recorded)
    })

    it('can save them while it is starting, which ends it', async () => {
      const { result } = await closed()
      let started: (result: object) => void = () => undefined
      api.startRecordingMain.mockReturnValue(new Promise((resolve) => (started = resolve)))
      let done = Promise.resolve()
      await act(async () => void (done = result.current.recordAgain()))
      expect(result.current.isRecordingAgain).toBe(true)
      await act(() => result.current.stop())
      expect(api.saveRecording.mock.lastCall?.[1].steps).toEqual(recorded)
      await act(async () => {
        started({ success: false, url: '', preloadPath: '', phoneError: 'cancelled' })
        await done
      })
      expect(useRecorderStore.getState().recordingTarget).toBeNull()
      expect(useRecorderStore.getState().isRecording).toBe(false)
    })
  })

  it('shows what is missing on this computer', async () => {
    const checks = [{ id: 'java', ok: false, detail: '', problem: 'missing' }]
    api.startRecordingMain.mockResolvedValue({ success: false, url: '', preloadPath: '', checks })
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(useMobileStore.getState().recordingProblem).toMatchObject({ checks })
    expect(useRecorderStore.getState().recordingTarget).toBeNull()
  })

  const refuse = (phoneError: string): void =>
    void api.startRecordingMain.mockResolvedValue({
      success: false,
      url: '',
      preloadPath: '',
      phoneError
    })
  it('takes a corrected text along when its element is picked again', async () => {
    const at = (text: string): ElementTarget => ({
      strategy: 'xpath',
      value: '//x',
      os: 'ios',
      locator: { by: 'mobileText', text }
    })
    const check = { id: 'c', kind: 'assert', check: 'textEquals' } as const
    const steps: Test['steps'] = [
      phoneSteps[0],
      { ...check, expected: 'Pending', element: at('Pending') }
    ]
    useRecorderStore.setState({
      activeTest: { ...test1, steps },
      activeTestSaved: true
    })
    const rec = await mount()
    let outcome: Promise<unknown> = Promise.resolve()
    act(() => {
      outcome = rec.rePick(1, { ...check, expected: 'Done', element: at('Pending') })
    })
    await act(() => vi.waitFor(() => expect(picked).toBeTruthy(), 3000))
    expect(api.startRecordingMain).toHaveBeenLastCalledWith('ios')
    // Main needs to know it is for a check: one that compares what it says
    expect(api.setPickMode.mock.lastCall).toEqual([true, 'repickText'])
    await act(async () => {
      picked?.({ element: at('Done') })
      await outcome
    })
    await expect(outcome).resolves.toEqual({ kind: 'picked' })
    const saved = api.saveRecording.mock.lastCall![1] as Test
    expect(saved.steps[1]).toEqual({ ...check, expected: 'Done', element: at('Done') })
  })

  it('picks an element to tap again as one to tap', async () => {
    const element: ElementTarget = {
      strategy: 'xpath',
      value: '//x',
      os: 'ios',
      locator: { by: 'mobileText', text: 'Buy' }
    }
    const steps: Test['steps'] = [phoneSteps[0], { id: 'c', kind: 'click', element }]
    useRecorderStore.setState({ activeTest: { ...test1, steps }, activeTestSaved: true })
    const rec = await mount()
    let outcome: Promise<unknown> = Promise.resolve()
    act(() => {
      outcome = rec.rePick(1)
    })
    await act(() => vi.waitFor(() => expect(picked).toBeTruthy(), 3000))
    expect(api.setPickMode.mock.lastCall).toEqual([true])
    await act(async () => {
      picked?.({ element })
      await outcome
    })
  })

  const problem = (): RecordingProblem | null => useMobileStore.getState().recordingProblem

  it('keeps the reason on the page, and can try again', async () => {
    refuse('sessionFailed')
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(problem()).toMatchObject({ error: 'sessionFailed' })
    expect(useRecorderStore.getState().recordingTarget).toBeNull()
    api.startRecordingMain.mockResolvedValue({ success: true, url: '', preloadPath: '', os: 'ios' })
    await act(async () => problem()!.retry!())
    expect(api.startRecordingMain).toHaveBeenCalledTimes(2)
    expect(problem()).toBeNull()
    expect(useRecorderStore.getState().recordingTarget).toEqual({ kind: 'test' })
  })

  it('tries again from the same step, also when it has moved', async () => {
    refuse('sessionFailed')
    const rec = await mount()
    await act(() => rec.recordFromHere(1, { kind: 'test' }))
    const moved = [phoneSteps[0], step('new'), phoneSteps[1]]
    useRecorderStore.setState({ activeTest: { ...test1, steps: moved } })
    api.startRecordingMain.mockResolvedValue({ success: true, url: '', preloadPath: '', os: 'ios' })
    await act(async () => problem()!.retry!())
    expect(api.replayInWebview).toHaveBeenCalledWith(moved)
  })

  it('says nothing about a start that the user cancelled', async () => {
    refuse('cancelled')
    const rec = await mount()
    await act(() => rec.start({ kind: 'test' }))
    expect(problem()).toBeNull()
    expect(mockToast.error).not.toHaveBeenCalled()
  })

  it('takes the reason away when another test is opened', async () => {
    refuse('sessionFailed')
    let go: (to: string) => void = () => {}
    const { result } = renderHook(
      () => {
        go = useNavigate()
        return useTestRecording()
      },
      { wrapper }
    )
    await act(() => result.current.start({ kind: 'test' }))
    expect(problem()).not.toBeNull()
    act(() => go('/overview/tests/y'))
    expect(problem()).toBeNull()
  })

  it('names no system for a test of custom code only', async () => {
    const code: Test['steps'] = [{ id: 'c', kind: 'custom', code: 'puts 1' }]
    useRecorderStore.setState({ activeTest: { ...test1, steps: code } })
    const rec = await mount()
    await act(() => rec.recordFromHere(0, { kind: 'test' }))
    expect(api.startRecordingMain).toHaveBeenLastCalledWith()
    act(() => useRecorderStore.getState().setRecordingTarget(null))
    // A website's steps are for main to refuse
    useRecorderStore.setState({ activeTest: { ...test1, steps: [step('web')] } })
    await act(() => rec.recordFromHere(0, { kind: 'test' }))
    expect(api.startRecordingMain).toHaveBeenLastCalledWith(null)
  })

  describe('stopping while the phone works', () => {
    const tap = { id: 'tap', kind: 'back' } as const
    const swipe = { id: 'sw', kind: 'swipe', os: 'ios', direction: 'up' } as const
    const scroll = { id: 'to', kind: 'scrollTo', element: { strategy: 'xpath', value: '' } } as const
    const events = [
      { type: 'scrolledTo', swipes: ['sw'], step: scroll },
      { type: 'step', step: tap }
    ]
    let finish: (events: object[]) => void
    const savedSteps = (): string[] =>
      api.saveRecording.mock.lastCall![1].steps.map(({ id }: { id: string }) => id)

    const recordOnPhone = async (): Promise<Awaited<ReturnType<typeof mountHook>>> => {
      const hook = await mountHook()
      await act(() => hook.result.current.start({ kind: 'test' }))
      await emit('recording-started', '', 'ios')
      await emit('new-recorded-step', swipe)
      api.finishPhoneAction.mockReturnValue(new Promise((resolve) => (finish = resolve)))
      api.saveRecording.mockClear()
      api.stopRecordingMain.mockClear()
      return hook
    }

    it('saves the step it is just doing, once', async () => {
      const { result } = await recordOnPhone()
      let stopped = Promise.resolve()
      act(() => void (stopped = result.current.stop()))
      expect(api.stopRecordingMain).not.toHaveBeenCalled()
      // Pressing it again meanwhile changes nothing
      await act(() => result.current.stop())
      expect(api.saveRecording).not.toHaveBeenCalled()
      // One of them is pushed first, the other later
      await emit('mobile-event', events[0])
      await act(async () => {
        finish(events)
        await stopped
      })
      await emit('new-recorded-step', tap)
      expect(savedSteps().slice(1)).toEqual(['to', 'tap'])
      const { activeTest } = useRecorderStore.getState()
      expect(activeTest!.steps.map(({ id }) => id).slice(1)).toEqual(['to', 'tap'])
      expect(api.stopRecordingMain).toHaveBeenCalledTimes(1)
      expect(api.saveRecording).toHaveBeenCalledTimes(1)
    })

    it('does not add again what it did before, though the user has deleted it', async () => {
      const { result } = await recordOnPhone()
      await emit('new-recorded-step', tap)
      act(() =>
        useRecorderStore
          .getState()
          .updateActiveTest((t) => t && { ...t, steps: t.steps.filter(({ id }) => id !== 'tap') })
      )
      api.finishPhoneAction.mockResolvedValue([events[1]])
      await act(() => result.current.stop())
      expect(savedSteps().slice(1)).toEqual(['sw'])
    })

    it('waits no longer than 10 seconds', async () => {
      const { result } = await recordOnPhone()
      vi.useFakeTimers()
      let stopped = Promise.resolve()
      act(() => void (stopped = result.current.stop()))
      await act(() => vi.advanceTimersByTimeAsync(9_900))
      expect(api.saveRecording).not.toHaveBeenCalled()
      await act(() => vi.advanceTimersByTimeAsync(200))
      vi.useRealTimers()
      await act(() => stopped)
      expect(savedSteps().slice(1)).toEqual(['sw'])
    })

    it('saves it also when the page is left, into the recorded test only', async () => {
      const { unmount } = await recordOnPhone()
      unmount()
      const other = { ...test1, id: 't9', steps: [step('z')] }
      useRecorderStore.setState({ activeTest: other })
      expect(api.stopRecordingMain).not.toHaveBeenCalled()
      await act(async () => finish(events))
      expect(api.saveRecording.mock.lastCall![1].id).toBe('t1')
      expect(savedSteps().slice(1)).toEqual(['to', 'tap'])
      expect(useRecorderStore.getState().activeTest).toEqual(other)
      expect(api.stopRecordingMain).toHaveBeenCalledTimes(1)
    })

    it('adds nothing twice when the page is left', async () => {
      const { unmount } = await recordOnPhone()
      await emit('new-recorded-step', tap)
      unmount()
      await act(async () => finish([events[1]]))
      expect(savedSteps().slice(1)).toEqual(['sw', 'tap'])
    })

    it('ends no recording that was started since', async () => {
      const { unmount } = await recordOnPhone()
      unmount()
      useRecorderStore.setState({ recordingTarget: { kind: 'draft' } })
      await act(async () => finish([]))
      expect(api.stopRecordingMain).not.toHaveBeenCalled()
      expect(savedSteps().slice(1)).toEqual(['sw'])
    })
  })
})
