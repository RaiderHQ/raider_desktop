import { describe, it, expect, vi, beforeEach } from 'vitest'
import toast from 'react-hot-toast'
import { useRunStore } from '@foundation/Stores/runStore'
import useRubyStore from '@foundation/Stores/rubyStore'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import type { TestRow } from '@foundation/testKey'
import type { RunScope } from '@shared/types/runEvents'
import { saveRunSettings } from '@foundation/run/runSettings'

const project = vi.hoisted(() => ({
  state: { projectPath: '/proj' as string | null, layout: null as { automation: string } | null }
}))
vi.mock('@foundation/Stores/projectStore', () => ({
  default: { getState: () => project.state, subscribe: () => (): void => {} }
}))
vi.mock('i18next', () => ({
  default: {
    t: (key: string, opts?: { name?: string }): string => (opts?.name ? `${key}:${opts.name}` : key)
  }
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }))

const api = {
  startRun: vi.fn(),
  runScheduleNow: vi.fn(),
  installRunPackages: vi.fn(),
  getRunDefaults: vi.fn(),
  cancelRun: vi.fn(),
  getActiveRun: vi.fn()
}
const origin = { route: '/overview/tests', label: 'Tests' }
const scope = { kind: 'all' } as const

beforeEach(() => {
  localStorage.clear()
  vi.mocked(toast.error).mockClear()
  Object.values(api).forEach((f) => f.mockReset())
  api.getRunDefaults.mockResolvedValue({ recommendedWorkers: 2, maxWorkers: 4 })
  ;(window as unknown as { api: typeof api }).api = api
  useRubyStore.setState({ rubyCommand: 'ruby' })
  project.state = { projectPath: '/proj', layout: null }
  useRunStore.setState({
    run: null,
    origin: null,
    isActive: false,
    isStarting: false,
    notReady: null,
    askingPackages: false,
    freshLoginNext: false
  })
})

describe('runStore.start', () => {
  it('sets the origin when started', async () => {
    api.startRun.mockResolvedValue({ runId: 'r1' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('started')
    expect(useRunStore.getState().origin).toEqual(origin)
  })
  it('toasts run.busy when busy', async () => {
    api.startRun.mockResolvedValue({ error: 'busy' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('busy')
    expect(toast.error).toHaveBeenCalledWith('run.busy')
    expect(useRunStore.getState().origin).toBeNull()
  })
  it('toasts schedules.errors.busy with the name while a scheduled run holds the project', async () => {
    api.startRun.mockResolvedValue({ error: 'scheduleBusy', name: 'nightly' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('busy')
    expect(toast.error).toHaveBeenCalledWith('schedules.errors.busy:nightly')
    expect(useRunStore.getState().origin).toBeNull()
  })
  it('falls back to run.busy when the scheduled run has no name', async () => {
    api.startRun.mockResolvedValue({ error: 'scheduleBusy' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('busy')
    expect(toast.error).toHaveBeenCalledWith('run.busy')
  })
  it('toasts schedules.errors.runningWrite when running.json cannot be written', async () => {
    api.startRun.mockResolvedValue({ error: 'runningWriteFailed' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    expect(toast.error).toHaveBeenCalledWith('schedules.errors.runningWrite')
    expect(useRunStore.getState().origin).toBeNull()
  })
  it('toasts other errors and stays inactive', async () => {
    api.startRun.mockResolvedValue({ error: 'Not a project test: x' })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    expect(toast.error).toHaveBeenCalledWith('Not a project test: x')
    expect(useRunStore.getState().isActive).toBe(false)
  })
  it('handles a thrown error the same way', async () => {
    api.startRun.mockRejectedValue(new Error('boom'))
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    expect(toast.error).toHaveBeenCalledWith('boom')
    expect(useRunStore.getState().isActive).toBe(false)
  })
  it('errors with recorder.noRuby when there is no ruby command', async () => {
    useRubyStore.setState({ rubyCommand: null })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    expect(toast.error).toHaveBeenCalledWith('recorder.noRuby')
    expect(api.startRun).not.toHaveBeenCalled()
  })
  it('sends the settings workers and quarantinedFails', async () => {
    project.state = { projectPath: '/proj', layout: { automation: 'selenium' } }
    saveRunSettings('/proj', {
      parallel: true,
      workers: 3,
      quarantinedFails: true,
      reuseLogins: true
    })
    api.startRun.mockResolvedValue({ runId: 'r1' })
    await useRunStore.getState().start(scope, origin)
    expect(api.startRun).toHaveBeenCalledWith({
      scope,
      workers: 3,
      rubyCommand: 'ruby',
      quarantinedFails: true
    })
  })
  it('sends loginState off when reuse is off', async () => {
    saveRunSettings('/proj', {
      parallel: false,
      workers: null,
      quarantinedFails: false,
      reuseLogins: false
    })
    api.startRun.mockResolvedValue({ runId: 'r1' })
    await useRunStore.getState().start(scope, origin)
    expect(api.startRun.mock.calls[0][0].loginState).toBe('off')
  })
  it('sends refresh once, then nothing', async () => {
    api.startRun.mockResolvedValue({ runId: 'r1' })
    useRunStore.getState().setFreshLoginNext(true)
    await useRunStore.getState().start(scope, origin)
    expect(api.startRun.mock.calls[0][0].loginState).toBe('refresh')
    expect(useRunStore.getState().freshLoginNext).toBe(false)
    await useRunStore.getState().start(scope, origin)
    expect('loginState' in api.startRun.mock.calls[1][0]).toBe(false)
  })
  it('keeps freshLoginNext on busy and error', async () => {
    useRunStore.getState().setFreshLoginNext(true)
    api.startRun.mockResolvedValue({ error: 'busy' })
    await useRunStore.getState().start(scope, origin)
    expect(useRunStore.getState().freshLoginNext).toBe(true)
    api.startRun.mockResolvedValue({ error: 'nope' })
    await useRunStore.getState().start(scope, origin)
    expect(useRunStore.getState().freshLoginNext).toBe(true)
    api.startRun.mockRejectedValue(new Error('boom'))
    await useRunStore.getState().start(scope, origin)
    expect(useRunStore.getState().freshLoginNext).toBe(true)
  })
})

describe('runStore.start, mobile', () => {
  const checks = [{ id: 'appium', ok: false, detail: '' }]

  it('keeps what is missing, with the run to try again, and shows no toast', async () => {
    api.startRun.mockResolvedValue({ error: 'mobileNotReady', checks })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    expect(useRunStore.getState().notReady).toEqual({ checks, scope, origin })
    expect(useRunStore.getState().origin).toBeNull()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('forgets it at the next start, and passes run anyway on', async () => {
    useRunStore.setState({ notReady: { checks: [], scope, origin } })
    api.startRun.mockResolvedValue({ runId: 'r1' })
    await useRunStore.getState().start(scope, origin, { skipMobileCheck: true })
    expect(useRunStore.getState().notReady).toBeNull()
    expect(api.startRun.mock.calls[0][0].skipMobileCheck).toBe(true)
  })

  it.each([
    ['cancelled', null],
    ['deviceTimeout', 'mobileRun.notStarted.deviceTimeout']
  ])('says why the phone was not started (%s), unless the user cancelled', async (reason, text) => {
    api.startRun.mockResolvedValue({ error: 'mobileNotStarted', reason })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    if (text) expect(toast.error).toHaveBeenCalledWith(text)
    else expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['otherPhone', { devices: ['R58M'] }],
    ['anyPhone', {}],
    ['unknownPhones', {}]
  ])('keeps what to change in the file (%s), and shows no toast', async (reason, more) => {
    api.startRun.mockResolvedValue({ error: 'mobileNotStarted', reason, ...more })
    expect(await useRunStore.getState().start(scope, origin)).toBe('error')
    const unsure = { reason, ...more }
    expect(useRunStore.getState().notReady).toEqual({ checks: [], unsure, scope, origin })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    { error: 'mobileNotReady', checks },
    { error: 'mobileNotStarted', reason: 'anyPhone' }
  ])('drops an answer about a project that is no longer open ($error)', async (answer) => {
    api.startRun.mockImplementation(async () => {
      project.state = { projectPath: '/other', layout: null }
      return answer
    })
    await useRunStore.getState().start(scope, origin)
    expect(useRunStore.getState().notReady).toBeNull()
  })

  it('ignores a second start while the first is on its way', async () => {
    let answer!: (value: unknown) => void
    api.startRun.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const first = useRunStore.getState().start(scope, origin)
    await vi.waitFor(() => expect(api.startRun).toHaveBeenCalled())
    expect(await useRunStore.getState().start(scope, origin)).toBe('busy')
    expect(useRunStore.getState().isStarting).toBe(true)
    expect(api.startRun).toHaveBeenCalledTimes(1)
    answer({ runId: 'r1' })
    expect(await first).toBe('started')
  })

  it('is starting until main has answered', async () => {
    let answer!: (value: unknown) => void
    api.startRun.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const pending = useRunStore.getState().start(scope, origin)
    expect(useRunStore.getState().isStarting).toBe(true)
    await vi.waitFor(() => expect(api.startRun).toHaveBeenCalled())
    answer({ error: 'busy' })
    await pending
    expect(useRunStore.getState().isStarting).toBe(false)
  })
})

describe('runStore.start, before the layout is known', () => {
  const parallel = {
    parallel: true,
    workers: 3,
    quarantinedFails: false,
    reuseLogins: false
  }
  beforeEach(() => {
    project.state = { projectPath: '/proj', layout: null }
    saveRunSettings('/proj', parallel)
    api.startRun.mockResolvedValue({ runId: 'r1' })
  })

  it('runs with the saved workers', async () => {
    expect(await useRunStore.getState().start(scope, origin)).toBe('started')
    expect(api.startRun.mock.calls[0][0].workers).toBe(3)
  })

  it('sends the login state', async () => {
    expect(await useRunStore.getState().start(scope, origin)).toBe('started')
    expect(api.startRun.mock.calls[0][0].loginState).toBe('off')
  })
})

describe('runStore finish hook', () => {
  const started = {
    type: 'run:started',
    runId: 'r1',
    startedAt: 't',
    scope,
    workers: 1,
    liveEvents: true
  } as const
  const finished = {
    type: 'run:finished',
    runId: 'r1',
    finishedAt: 't',
    exitCode: 0,
    status: 'passed',
    counts: { total: 1, passed: 1, failed: 0, quarantined: 0, pending: 0, skipped: 0 }
  } as const

  it('notifies once per run:finished, and not for a restored one', async () => {
    const shown: unknown[] = []
    vi.stubGlobal(
      'Notification',
      class {
        constructor(...args: unknown[]) {
          shown.push(args)
        }
      }
    )
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    useRunStore.getState().ingest(started)
    useRunStore.getState().ingest(finished)
    expect(shown).toHaveLength(1)

    shown.length = 0
    api.getActiveRun = vi.fn().mockResolvedValue({
      runId: 'r1',
      projectPath: '/proj',
      request: { scope, rubyCommand: 'ruby' },
      events: [started, finished]
    })
    await useRunStore.getState().restore()
    expect(shown).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})

describe('runStore.startSchedule', () => {
  const scheduleOrigin = { route: '/overview', label: 'nightly' }

  it('sends the name and the usual run settings, never a scope or headed', async () => {
    saveRunSettings('/proj', {
      parallel: true,
      workers: 3,
      quarantinedFails: true,
      reuseLogins: false
    })
    api.runScheduleNow.mockResolvedValue({ runId: 'r1' })
    expect(await useRunStore.getState().startSchedule('nightly', scheduleOrigin)).toBe('started')
    expect(api.runScheduleNow).toHaveBeenCalledWith('ruby', {
      name: 'nightly',
      workers: 3,
      quarantinedFails: true,
      loginState: 'off'
    })
    expect(useRunStore.getState().origin).toEqual(scheduleOrigin)
    expect(api.startRun).not.toHaveBeenCalled()
  })

  it.each([
    [{ error: 'busy' }, 'busy', 'run.busy'],
    [{ error: 'scheduleBusy', name: 'other' }, 'busy', 'schedules.errors.busy:other'],
    [{ error: 'runningWriteFailed' }, 'error', 'schedules.errors.runningWrite'],
    [{ error: 'needs42' }, 'error', 'schedules.errors.needs42'],
    [{ error: 'rubyCantRun' }, 'error', 'schedules.errors.rubyCantRun'],
    [{ error: 'packagesMissing' }, 'error', 'schedules.errors.packagesMissing'],
    [{ error: 'ruby' }, 'error', 'schedules.noRuby'],
    [{ error: 'refused', message: 'Invalid tag: x' }, 'error', 'Invalid tag: x'],
    [{ error: 'timeout' }, 'error', 'schedules.cliFailed']
  ])('maps %j', async (result, outcome, toastText) => {
    api.runScheduleNow.mockResolvedValue(result)
    expect(await useRunStore.getState().startSchedule('nightly', scheduleOrigin)).toBe(outcome)
    expect(toast.error).toHaveBeenCalledWith(toastText)
    expect(useRunStore.getState().origin).toBeNull()
  })
})

describe('tests that were recorded on the other kind of phone', () => {
  const row = (name: string, os?: 'ios' | 'android', tags: string[] = []): TestRow => ({
    name,
    file: `spec/${name}_spec.rb`,
    ownership: 'recorded',
    tags,
    ...(os && { os })
  })
  const getDeviceSettings = vi.fn()
  beforeEach(() => {
    Object.assign(window.api, { getDeviceSettings })
    getDeviceSettings.mockReset().mockResolvedValue({ runOn: 'android' })
    api.startRun.mockResolvedValue({ runId: 'r1' })
    useRunStore.setState({ otherPhone: null })
    useTestsListStore.setState({
      rows: [row('one', 'ios', ['smoke']), row('two', 'ios'), row('three', 'android'), row('four')]
    })
  })
  const file = (name: string): string => `spec/${name}_spec.rb`

  it.each<[string, RunScope, number]>([
    ['all', { kind: 'all' }, 2],
    ['ticked', { kind: 'files', files: [file('one'), file('three')] }, 1],
    ['one example', { kind: 'locations', locations: [`${file('two')}:12`] }, 1],
    ['a tag', { kind: 'tags', tags: ['smoke'] }, 1]
  ])('asks before running %s', async (_what, asked, count) => {
    expect(await useRunStore.getState().start(asked, origin)).toBe('asked')
    expect(api.startRun).not.toHaveBeenCalled()
    const { otherPhone } = useRunStore.getState()
    expect(otherPhone).toMatchObject({ recordedOn: 'ios', count })
    otherPhone!.go()
    await vi.waitFor(() => expect(api.startRun).toHaveBeenCalledTimes(1))
    expect(api.startRun).toHaveBeenCalledWith(expect.objectContaining({ scope: asked }))
    expect(useRunStore.getState().otherPhone).toBeNull()
  })

  it.each([
    ['the tests fit', { kind: 'files', files: [file('three'), file('four')] }, {}],
    ['no kind is chosen', { kind: 'all' }, { runOn: undefined }],
    ['the settings cannot be read', { kind: 'all' }, { error: 'x' }]
  ] as [string, RunScope, object][])('just runs when %s', async (_when, asked, settings) => {
    getDeviceSettings.mockResolvedValue({ runOn: 'android', ...settings })
    expect(await useRunStore.getState().start(asked, origin)).toBe('started')
    expect(useRunStore.getState().otherPhone).toBeNull()
  })
})

describe('packages that are missing', () => {
  const question = { id: 'q1', names: ['rspec'], exact: true, place: null }
  const store = (): ReturnType<typeof useRunStore.getState> => useRunStore.getState()
  const begin = (runId: string): void =>
    store().ingest({
      type: 'run:started',
      runId,
      startedAt: 't0',
      scope: { kind: 'files', files: ['spec/a_spec.rb'] },
      workers: 1,
      liveEvents: true
    })
  const needsPackages = (runId: string): void =>
    store().ingest({
      type: 'run:finished',
      runId,
      finishedAt: 't1',
      exitCode: null,
      status: 'needsPackages',
      counts: { total: 0, passed: 0, failed: 0, quarantined: 0, pending: 0, skipped: 0 },
      packages: question
    })

  beforeEach(() => vi.spyOn(document, 'hasFocus').mockReturnValue(true))

  it('asks when a run ended for want of them, and installs nothing by itself', () => {
    begin('r1')
    expect(store().askingPackages).toBe(false)
    needsPackages('r1')
    expect(store()).toMatchObject({ askingPackages: true, isActive: false })
    expect(store().run?.finished?.packages).toEqual(question)
    expect(api.installRunPackages).not.toHaveBeenCalled()
  })

  it('a run that starts closes the question, which would hold off the menu for good', () => {
    begin('r1')
    needsPackages('r1')
    begin('r2')
    expect(store().askingPackages).toBe(false)
  })

  it('does not ask over another project', () => {
    begin('r1')
    project.state = { projectPath: '/other', layout: null }
    needsPackages('r1')
    expect(store().askingPackages).toBe(false)
  })

  it('a yes goes to main with the id of the question, and the run keeps its origin', async () => {
    useRunStore.setState({ origin })
    begin('r1')
    needsPackages('r1')
    api.installRunPackages.mockResolvedValue({ runId: 'r2' })
    expect(await store().installPackages()).toBe('started')
    expect(api.installRunPackages).toHaveBeenCalledWith('q1')
    expect(api.startRun).not.toHaveBeenCalled()
    expect(store()).toMatchObject({ askingPackages: false, origin })
  })

  it('without a question there is nothing to say yes to', async () => {
    begin('r1')
    expect(await store().installPackages()).toBe('error')
    expect(api.installRunPackages).not.toHaveBeenCalled()
  })

  it('a yes that comes too late says to run the tests again', async () => {
    begin('r1')
    needsPackages('r1')
    api.installRunPackages.mockResolvedValue({ error: 'packagesAsked' })
    expect(await store().installPackages()).toBe('error')
    expect(toast.error).toHaveBeenCalledWith('packages.askAgain')
  })

  it('after a reload the run is back, without the question on top', async () => {
    const events = [
      {
        type: 'run:started',
        runId: 'r1',
        startedAt: 't0',
        scope,
        workers: 1,
        liveEvents: true
      },
      {
        type: 'run:finished',
        runId: 'r1',
        finishedAt: 't1',
        exitCode: null,
        status: 'needsPackages',
        counts: { total: 0, passed: 0, failed: 0, quarantined: 0, pending: 0, skipped: 0 },
        packages: question
      }
    ]
    api.getActiveRun.mockResolvedValue({ runId: 'r1', projectPath: '/proj', request: {}, events })
    await store().restore()
    expect(store().run?.finished?.packages).toEqual(question)
    expect(store().askingPackages).toBe(false)
  })
})
