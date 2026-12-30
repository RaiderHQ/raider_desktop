// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RunEvent, RunRequest } from '../../../src/shared/types/runEvents'
import type { MobileCheck } from '../../../src/shared/types/mobile'
import type { ProjectLayout } from '../../../src/shared/types/projectLayout'

vi.mock('electron', () => ({ app: { getPath: vi.fn(() => os.tmpdir()) } }))
vi.mock('../../../src/main/handlers/longship/pushToLongship', () => ({
  pushToLongship: vi.fn(async () => undefined)
}))
// Activation is resolved unless a test holds it open
let activation: Promise<void> = Promise.resolve()
vi.mock('../../../src/main/handlers/project/setActiveProject', () => ({
  activationSettled: vi.fn(() => activation)
}))
const mobile = vi.hoisted(() => ({ ensureReady: vi.fn(), endRunAppium: vi.fn(async () => {}) }))
vi.mock('../../../src/main/handlers/mobile/ensureReady', () => ({
  ensureReady: mobile.ensureReady
}))
vi.mock('../../../src/main/handlers/mobile/appiumServer', async (original) => ({
  ...(await original<object>()),
  endRunAppium: mobile.endRunAppium
}))
const LISTED = ['spec/a_spec.rb', 'spec/b_spec.rb']
vi.mock('../../../src/main/handlers/tests/projectTestIpc', () => ({
  listedFiles: vi.fn(async (files: unknown[]) => {
    for (const file of files) {
      if (typeof file !== 'string' || !LISTED.includes(file)) {
        throw new Error(`Not a project test: ${String(file)}`)
      }
    }
    return { projectPath: '', layout: {}, files }
  })
}))

import { appState } from '../../../src/main/handlers/appState'
import { pushToLongship } from '../../../src/main/handlers/longship/pushToLongship'
import { shellQuote } from '../../../src/main/utils/shellCommand'
import { listedFiles } from '../../../src/main/handlers/tests/projectTestIpc'
import { setPhoneRecording } from '../../../src/main/handlers/mobile/recorder/active'
import {
  cancelRun,
  getActiveRun,
  GEM_TOO_OLD,
  killActiveRun,
  startRun,
  type RunnerDeps
} from '../../../src/main/handlers/run/runner'

const FIXTURE = path.join(__dirname, 'fixtures', 'fake-run.mjs')
const LIVE_LOCK = 'GEM\n  specs:\n    raider_reporter (0.11.0)\n'
const OLD_LOCK = 'GEM\n  specs:\n    raider_reporter (0.10.0)\n'

const test = (id: string): Record<string, unknown> => ({
  id,
  file: 'spec/a_spec.rb',
  line: 3,
  description: id,
  full_name: `A ${id}`
})
const plan = (...ids: string[]): object => ({ v: 1, type: 'plan', tests: ids.map(test) })
const started = (id: string): object => ({ v: 1, type: 'started', ...test(id) })
const finished = (id: string, status: string): object => ({ v: 1, type: 'finished', id, status })

const ALL: RunRequest = { scope: { kind: 'all' }, rubyCommand: 'ruby' }
const LAYOUT: ProjectLayout = {
  framework: 'rspec',
  automation: 'selenium',
  specPath: 'spec',
  featurePath: 'features',
  helperPath: 'helpers',
  recordable: true
}

describe('runner', () => {
  let project: string
  let tempRoot: string
  let events: RunEvent[]
  let deps: Partial<RunnerDeps> & { spawnCommand: ReturnType<typeof vi.fn> }
  let script: object

  const fakeSpawn = (_cmd: string, cwd: string, env: NodeJS.ProcessEnv): ReturnType<typeof spawn> =>
    spawn(process.execPath, [FIXTURE], {
      cwd,
      env: { ...env, FAKE_SCRIPT: JSON.stringify(script) },
      detached: process.platform !== 'win32'
    })

  const waitFor = async <T>(fn: () => T | undefined, ms = 5000): Promise<T> => {
    const until = Date.now() + ms
    for (;;) {
      const value = fn()
      if (value !== undefined) return value
      if (Date.now() > until) throw new Error('timed out waiting')
      await new Promise((r) => setTimeout(r, 10))
    }
  }

  const finishedEvent = (
    runId: string,
    ms?: number
  ): Promise<Extract<RunEvent, { type: 'run:finished' }>> =>
    waitFor(
      () =>
        events.find(
          (e): e is Extract<RunEvent, { type: 'run:finished' }> =>
            e.type === 'run:finished' && e.runId === runId
        ),
      ms
    )

  const run = async (request: RunRequest = ALL): Promise<string> => {
    const result = await startRun(request, deps)
    if (!('runId' in result)) throw new Error(`startRun failed: ${result.error}`)
    return result.runId
  }

  const ofRun = (runId: string): RunEvent[] => events.filter((e) => e.runId === runId)

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-project-'))
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-temp-'))
    fs.mkdirSync(path.join(project, 'spec'))
    fs.writeFileSync(path.join(project, 'Gemfile.lock'), LIVE_LOCK)
    appState.projectPath = project
    appState.layout = null
    events = []
    script = { steps: [] }
    deps = {
      send: (e: RunEvent): void => {
        events.push(e)
      },
      spawnCommand: vi.fn(fakeSpawn),
      tempRoot,
      ensureBundle: async (): Promise<{ ok: boolean }> => ({ ok: true }),
      graceMs: 200
    }
    vi.mocked(pushToLongship).mockClear()
  })

  afterEach(async () => {
    // A failed test must not leave the app-wide run busy for the next one
    const active = getActiveRun()
    if (active && !active.events.some((e) => e.type === 'run:finished')) {
      await cancelRun(active.runId)
      await finishedEvent(active.runId, 15_000)
    }
    fs.rmSync(project, { recursive: true, force: true })
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('refuses to run a project on a ruby_raider below 4.0 and spawns nothing', async () => {
    appState.layout = {
      ...LAYOUT,
      recordable: false,
      rubyRaiderVersion: '3.15.2',
      runtimeSupported: false
    }
    expect(await startRun(ALL, deps)).toEqual({ error: GEM_TOO_OLD })
    expect(deps.spawnCommand).not.toHaveBeenCalled()
    expect(events).toEqual([])
    expect(getActiveRun()).toBeNull()
    // The refusal does not leave the runner busy
    appState.layout = { ...LAYOUT, rubyRaiderVersion: '4.0.0' }
    script = { steps: [{ event: plan('t1') }, { event: finished('t1', 'passed') }], exitCode: 0 }
    const runId = await run()
    await finishedEvent(runId)
    expect(deps.spawnCommand).toHaveBeenCalledTimes(1)
  })

  for (const [label, layout] of [
    ['a 4.0 lock', { ...LAYOUT, rubyRaiderVersion: '4.0.0' }],
    ['an unknown version', LAYOUT],
    ['no layout', null]
  ] as const) {
    it(`runs with ${label}`, async () => {
      appState.layout = layout
      script = { steps: [{ event: plan('t1') }, { event: finished('t1', 'passed') }], exitCode: 0 }
      const runId = await run()
      const done = await finishedEvent(runId)
      expect(done).toMatchObject({ status: 'passed', exitCode: 0 })
      expect(deps.spawnCommand).toHaveBeenCalledTimes(1)
    })
  }

  it('streams started, phase booting→running, examples and finished passed', async () => {
    script = {
      steps: [
        { event: plan('t1') },
        { event: started('t1'), stdout: 'running t1\n' },
        { event: finished('t1', 'passed'), delay: 20 }
      ],
      exitCode: 0
    }
    const runId = await run()
    const done = await finishedEvent(runId)

    const sequence = ofRun(runId)
      .filter((e) => e.type !== 'run:output')
      .map((e) =>
        e.type === 'run:phase'
          ? `phase:${e.phase}`
          : e.type === 'run:example'
            ? `example:${e.status}`
            : e.type
      )
    expect(sequence).toEqual([
      'run:started',
      'phase:booting',
      'phase:running',
      'run:planned',
      'example:started',
      'example:passed',
      'run:finished'
    ])
    const startedEvent = ofRun(runId)[0] as Extract<RunEvent, { type: 'run:started' }>
    expect(startedEvent).toMatchObject({ workers: 1, liveEvents: true })
    expect(done).toMatchObject({ status: 'passed', exitCode: 0 })
    expect(done.counts).toMatchObject({ total: 1, passed: 1 })
    const stdout = ofRun(runId)
      .filter((e) => e.type === 'run:output')
      .map((e) => (e.type === 'run:output' ? e.chunk : ''))
      .join('')
    expect(stdout).toContain('running t1')

    const [cmd, cwd, env] = deps.spawnCommand.mock.calls[0]
    expect(cmd).toContain('ruby -S bundle exec rspec')
    expect(cwd).toBe(project)
    expect(env.RAIDER_EVENTS_DIR).toBe(path.join(tempRoot, runId))
    expect(env.RUBYOPT).toContain('-EUTF-8')
    expect(String(env.PATH)).not.toContain(path.join('node_modules', '.bin'))
    await waitFor(() => (vi.mocked(pushToLongship).mock.calls.length ? true : undefined))
    expect(vi.mocked(pushToLongship).mock.calls[0][0]).toBe(true)
  })

  it('hides a password of the environment in the output, also without a line end', async () => {
    const HIDDEN = '(hidden, because it could be a password)'
    vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
    script = { steps: [{ stdout: 'I type From-env-1\nand From-env-1' }], exitCode: 0 }
    const runId = await run()
    await finishedEvent(runId)
    vi.unstubAllEnvs()
    const output = ofRun(runId).map((e) => (e.type === 'run:output' ? e.chunk : ''))
    expect(output.join('')).toBe(`I type ${HIDDEN}\nand ${HIDDEN}`)
  })

  it('a parallel run splits output by worker prefix and tags events with the worker', async () => {
    script = {
      steps: [
        { event: plan('t1'), worker: 2 },
        { stdout: '[TEST GROUP 2] two\n[TEST GROUP ' },
        { stdout: '] one\n', delay: 80 },
        { event: finished('t1', 'passed'), worker: 2 }
      ],
      exitCode: 0
    }
    const runId = await run({ ...ALL, workers: 2 })
    await finishedEvent(runId)
    expect(deps.spawnCommand.mock.calls[0][0]).toContain('parallel_rspec -n 2')
    const output = ofRun(runId).flatMap((e) =>
      e.type === 'run:output' ? [[e.worker, e.chunk] as const] : []
    )
    expect(output).toEqual([
      [2, 'two\n'],
      [1, 'one\n']
    ])
    expect(ofRun(runId).find((e) => e.type === 'run:planned')).toMatchObject({ worker: 2 })
  })

  it('exit 1 with a failed example finishes failed', async () => {
    script = {
      steps: [{ event: plan('t1') }, { event: finished('t1', 'failed') }],
      exitCode: 1
    }
    const runId = await run()
    const done = await finishedEvent(runId)
    expect(done).toMatchObject({ status: 'failed', exitCode: 1 })
    expect(done.counts).toMatchObject({ total: 1, failed: 1 })
  })

  it('a crash after the plan, before any result, finishes errored', async () => {
    script = { steps: [{ event: plan('t1', 't2') }], exitCode: 1 }
    const runId = await run()
    const done = await finishedEvent(runId)
    expect(done).toMatchObject({ status: 'errored', exitCode: 1 })
    expect(done.counts).toMatchObject({ total: 2, passed: 0, failed: 0 })
  })

  it('exit before any plan finishes errored with stderr in run:output', async () => {
    script = { steps: [{ stderr: 'LoadError: cannot load such file\n' }], exitCode: 1 }
    const runId = await run()
    const done = await finishedEvent(runId)
    expect(done.status).toBe('errored')
    const stderr = ofRun(runId).filter((e) => e.type === 'run:output' && e.stream === 'stderr')
    expect(stderr.map((e) => (e.type === 'run:output' ? e.chunk : '')).join('')).toContain(
      'LoadError'
    )
  })

  it('starts nothing while a phone is recorded', async () => {
    setPhoneRecording(true)
    try {
      expect(await startRun(ALL, deps)).toEqual({ error: 'recording' })
    } finally {
      setPhoneRecording(false)
    }
  })

  it("second startRun while running returns {error:'busy'}", async () => {
    script = { steps: [], hang: true }
    // Two calls in the same tick: the slot is taken before validation awaits
    const [first, second] = await Promise.all([startRun(ALL, deps), startRun(ALL, deps)])
    expect(first).toHaveProperty('runId')
    expect(second).toEqual({ error: 'busy' })
    expect(await startRun(ALL, deps)).toEqual({ error: 'busy' })
    await waitFor(() => events.find((e) => e.type === 'run:phase' && e.phase === 'booting'))
    expect(deps.spawnCommand).toHaveBeenCalledTimes(1)
    expect(getActiveRun()?.projectPath).toBe(project)
  })

  it.skipIf(process.platform === 'win32')(
    'cancel sends SIGINT and finishes cancelled',
    async () => {
      script = { steps: [{ event: plan('t1') }], hang: true }
      const runId = await run()
      await waitFor(() => events.find((e) => e.type === 'run:planned'))
      await cancelRun(runId)
      const done = await finishedEvent(runId)
      expect(done.status).toBe('cancelled')
      const out = ofRun(runId)
        .map((e) => (e.type === 'run:output' ? e.chunk : ''))
        .join('')
      expect(out).toContain('fake: got SIGINT')
      expect(done.exitCode).toBe(130)
    }
  )

  it.skipIf(process.platform === 'win32')(
    'cancel escalates to SIGKILL after graceMs when SIGINT is ignored',
    async () => {
      script = { steps: [{ event: plan('t1') }], hang: true, ignoreSigint: true }
      const runId = await run()
      await waitFor(() => events.find((e) => e.type === 'run:planned'))
      const cancelledAt = Date.now()
      await cancelRun(runId)
      const done = await finishedEvent(runId)
      expect(Date.now() - cancelledAt).toBeGreaterThanOrEqual(150)
      expect(done.status).toBe('cancelled')
      expect(done.exitCode).toBeNull()
      const out = ofRun(runId)
        .map((e) => (e.type === 'run:output' ? e.chunk : ''))
        .join('')
      expect(out).toContain('fake: got SIGINT')
    }
  )

  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ESRCH'
    }
  }

  /** Starts a run whose child leaves a SIGINT-ignoring grandchild in its own process group. */
  const runWithGrandchild = async (): Promise<{ runId: string; grandchild: number }> => {
    const pidFile = path.join(project, 'grandchild.pid')
    script = { steps: [{ event: plan('t1') }], hang: true, ignoreSigint: true, grandchild: pidFile }
    const runId = await run()
    await waitFor(() => events.find((e) => e.type === 'run:planned'))
    const grandchild = Number(fs.readFileSync(pidFile, 'utf8'))
    expect(alive(grandchild)).toBe(true)
    return { runId, grandchild }
  }

  const reap = (pid: number): void => {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }

  it.skipIf(process.platform === 'win32')(
    'cancel kills a grandchild in its own process group after the grace period',
    async () => {
      const { runId, grandchild } = await runWithGrandchild()
      try {
        await cancelRun(runId)
        const done = await finishedEvent(runId)
        expect(done.status).toBe('cancelled')
        await waitFor(() => (alive(grandchild) ? undefined : true), 2000)
      } finally {
        reap(grandchild)
      }
    }
  )

  it.skipIf(process.platform === 'win32')(
    'killActiveRun kills a grandchild in its own process group',
    async () => {
      deps.graceMs = 10_000
      const { runId, grandchild } = await runWithGrandchild()
      try {
        killActiveRun()
        await finishedEvent(runId, 2000)
        await waitFor(() => (alive(grandchild) ? undefined : true), 2000)
      } finally {
        reap(grandchild)
      }
    }
  )

  it('uses the Gemfile.lock written by the bundle install for the run.json fallback', async () => {
    fs.rmSync(path.join(project, 'Gemfile.lock'))
    deps.ensureBundle = async (projectPath, _r, onInstalling): Promise<{ ok: boolean }> => {
      onInstalling()
      fs.writeFileSync(path.join(projectPath, 'Gemfile.lock'), LIVE_LOCK)
      return { ok: true }
    }
    // Live and planned: counts come from the plan, not run.json (degraded would count the failure)
    script = { steps: [{ event: plan('t1') }, { runJson: ['failed'] }], exitCode: 0 }
    const runId = await run()
    const done = await finishedEvent(runId)
    const sequence = ofRun(runId).filter((e) => e.type === 'run:started' || e.type === 'run:phase')
    expect(sequence[0]).toMatchObject({ type: 'run:started', liveEvents: false })
    expect(sequence[1]).toMatchObject({ type: 'run:phase', phase: 'installing' })
    expect(done.status).toBe('passed')
    expect(done.counts).toMatchObject({ total: 1, failed: 0 })
  })

  it('live mode without a plan finishes like degraded mode', async () => {
    // Reporter 0.11 in the lock but the formatter not loaded: no events at all
    script = { steps: [{ stdout: 'tests ran\n' }], exitCode: 0 }
    const passing = await run()
    expect((await finishedEvent(passing)).status).toBe('passed')

    script = { steps: [], exitCode: 1 }
    const crashed = await run()
    expect((await finishedEvent(crashed)).status).toBe('errored')

    script = { steps: [{ runJson: ['passed', 'failed'] }], exitCode: 1 }
    const failing = await run()
    const done = await finishedEvent(failing)
    expect(done.status).toBe('failed')
    expect(done.counts).toMatchObject({ total: 2, passed: 1, failed: 1 })
  })

  it.skipIf(process.platform === 'win32')('creates the run dirs owner-only', async () => {
    fs.chmodSync(tempRoot, 0o755)
    const runId = await run()
    await finishedEvent(runId)
    expect(fs.statSync(tempRoot).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.join(tempRoot, runId)).mode & 0o777).toBe(0o700)
  })

  it('checks every requested file against one project listing', async () => {
    vi.mocked(listedFiles).mockClear()
    const files = await run({
      scope: { kind: 'files', files: ['spec/a_spec.rb', 'spec/b_spec.rb'] },
      rubyCommand: 'ruby'
    })
    await finishedEvent(files)
    expect(listedFiles).toHaveBeenCalledTimes(1)
    expect(listedFiles).toHaveBeenCalledWith(['spec/a_spec.rb', 'spec/b_spec.rb'])

    vi.mocked(listedFiles).mockClear()
    const locations = await run({
      scope: { kind: 'locations', locations: ['spec/a_spec.rb:3', 'spec/b_spec.rb:9'] },
      rubyCommand: 'ruby'
    })
    await finishedEvent(locations)
    expect(listedFiles).toHaveBeenCalledTimes(1)
    expect(listedFiles).toHaveBeenCalledWith(['spec/a_spec.rb', 'spec/b_spec.rb'])
  })

  it('degraded mode: liveEvents false, no plan, finishes by exit code', async () => {
    fs.writeFileSync(path.join(project, 'Gemfile.lock'), OLD_LOCK)
    // A stale run.json from an earlier run must not be counted
    fs.mkdirSync(path.join(project, 'raider-results'))
    fs.writeFileSync(
      path.join(project, 'raider-results', 'run.json'),
      JSON.stringify({
        run: { finished_at: '2020-01-01T00:00:00.000Z' },
        results: [{ status: 'failed' }]
      })
    )
    script = { steps: [{ stdout: 'tests ran\n' }], exitCode: 0 }
    const first = await run()
    const stale = await finishedEvent(first)
    expect(ofRun(first)[0]).toMatchObject({ type: 'run:started', liveEvents: false })
    expect(stale.status).toBe('passed')
    expect(stale.counts).toMatchObject({ total: 0, failed: 0 })

    script = {
      steps: [{ runJson: ['passed', 'failed', 'pending', 'quarantined'] }],
      exitCode: 1
    }
    const second = await run()
    const done = await finishedEvent(second)
    expect(ofRun(second).some((e) => e.type === 'run:planned')).toBe(false)
    expect(done.status).toBe('failed')
    expect(done.counts).toEqual({
      total: 4,
      passed: 1,
      failed: 1,
      quarantined: 1,
      pending: 1,
      skipped: 0
    })
  })

  it('rejects an unlisted file and an invalid ruby command without spawning', async () => {
    expect(
      await startRun(
        { scope: { kind: 'files', files: ['spec/secret_spec.rb'] }, rubyCommand: 'ruby' },
        deps
      )
    ).toHaveProperty('error')
    expect(
      await startRun(
        { scope: { kind: 'locations', locations: ['spec/secret_spec.rb:4'] }, rubyCommand: 'ruby' },
        deps
      )
    ).toHaveProperty('error')
    expect(
      await startRun(
        { scope: { kind: 'files', files: ['spec/a_spec.rb'] }, rubyCommand: 'ruby; rm -rf /' },
        deps
      )
    ).toHaveProperty('error')
    expect(
      await startRun({ scope: { kind: 'files', files: [] }, rubyCommand: 'ruby' }, deps)
    ).toHaveProperty('error')
    expect(
      await startRun({ scope: { kind: 'tags', tags: [] }, rubyCommand: 'ruby' }, deps)
    ).toHaveProperty('error')
    expect(
      await startRun({ scope: { kind: 'tags', tags: ['a b'] }, rubyCommand: 'ruby' }, deps)
    ).toHaveProperty('error')
    expect(deps.spawnCommand).not.toHaveBeenCalled()
    expect(events).toEqual([])

    // A listed location is accepted
    script = { steps: [], exitCode: 0 }
    const runId = await run({
      scope: { kind: 'locations', locations: ['spec/a_spec.rb:12'] },
      rubyCommand: 'ruby'
    })
    await finishedEvent(runId)
    expect(deps.spawnCommand.mock.calls[0][0]).toContain(shellQuote('spec/a_spec.rb:12'))
  })

  describe('loginState', () => {
    const inherited = process.env.RAIDER_LOGIN_STATE
    afterEach(() => {
      if (inherited === undefined) delete process.env.RAIDER_LOGIN_STATE
      else process.env.RAIDER_LOGIN_STATE = inherited
    })

    it.each(['off', 'refresh'] as const)('sets RAIDER_LOGIN_STATE=%s', async (loginState) => {
      script = { steps: [], exitCode: 0 }
      await finishedEvent(await run({ ...ALL, loginState }))
      expect(deps.spawnCommand.mock.calls[0][2].RAIDER_LOGIN_STATE).toBe(loginState)
    })

    it('removes an inherited RAIDER_LOGIN_STATE when loginState is unset', async () => {
      process.env.RAIDER_LOGIN_STATE = 'off'
      script = { steps: [], exitCode: 0 }
      await finishedEvent(await run(ALL))
      expect(deps.spawnCommand.mock.calls[0][2]).not.toHaveProperty('RAIDER_LOGIN_STATE')
    })

    it.each(['', 'OFF', 'reuse', 1])('rejects loginState %s without spawning', async (bad) => {
      expect(
        await startRun({ ...ALL, loginState: bad } as unknown as RunRequest, deps)
      ).toHaveProperty('error')
      expect(deps.spawnCommand).not.toHaveBeenCalled()
      expect(events).toEqual([])
    })
  })

  it('installing phase is sent only when ensureBundle reports missing gems', async () => {
    const phases = (runId: string): string[] =>
      ofRun(runId).flatMap((e) => (e.type === 'run:phase' ? [e.phase] : []))

    const ready = await run()
    await finishedEvent(ready)
    expect(phases(ready)).not.toContain('installing')

    deps.ensureBundle = async (_p, _r, onInstalling): Promise<{ ok: boolean; error?: string }> => {
      onInstalling()
      return { ok: true }
    }
    const installed = await run()
    await finishedEvent(installed)
    expect(phases(installed).slice(0, 2)).toEqual(['installing', 'booting'])

    deps.ensureBundle = async (_p, _r, onInstalling): Promise<{ ok: boolean; error?: string }> => {
      onInstalling()
      return { ok: false, error: 'Could not find gem rspec' }
    }
    deps.spawnCommand.mockClear()
    const broken = await run()
    const done = await finishedEvent(broken)
    expect(done.status).toBe('errored')
    expect(deps.spawnCommand).not.toHaveBeenCalled()
    expect(
      ofRun(broken).some(
        (e) => e.type === 'run:output' && e.chunk.includes('Could not find gem rspec')
      )
    ).toBe(true)
  })

  it("removes the previous run's temp dir on the next start", async () => {
    const first = await run()
    await finishedEvent(first)
    expect(fs.existsSync(path.join(tempRoot, first))).toBe(true)

    const second = await run()
    await finishedEvent(second)
    expect(fs.existsSync(path.join(tempRoot, first))).toBe(false)
    expect(fs.existsSync(path.join(tempRoot, second))).toBe(true)
  })

  it.skipIf(process.platform === 'win32')(
    'a cancel between exit and run:finished neither changes the status nor signals',
    async () => {
      script = { steps: [{ event: plan('t1') }, { event: finished('t1', 'passed') }], exitCode: 0 }
      const killSpy = vi.spyOn(process, 'kill')
      let runId = ''
      deps.spawnCommand.mockImplementationOnce(
        (cmd: string, cwd: string, env: NodeJS.ProcessEnv) => {
          const child = fakeSpawn(cmd, cwd, env)
          // Registered before the runner's own 'close' listener; the microtask runs after it,
          // while the runner is still draining the tail
          child.on('close', () => queueMicrotask(() => void cancelRun(runId)))
          return child
        }
      )
      try {
        runId = await run()
        const done = await finishedEvent(runId)
        expect(done).toMatchObject({ status: 'passed', exitCode: 0 })
        expect(killSpy).not.toHaveBeenCalled()
      } finally {
        killSpy.mockRestore()
      }
    }
  )

  it.skipIf(process.platform === 'win32')(
    'killActiveRun SIGKILLs the running process group at once',
    async () => {
      expect(() => killActiveRun()).not.toThrow() // no run yet: nothing to kill
      deps.graceMs = 10_000
      script = { steps: [{ event: plan('t1') }], hang: true, ignoreSigint: true }
      const runId = await run()
      await waitFor(() => events.find((e) => e.type === 'run:planned'))
      const killSpy = vi.spyOn(process, 'kill')
      try {
        killActiveRun()
        const pid = deps.spawnCommand.mock.results[0].value.pid
        expect(killSpy).toHaveBeenCalledWith(-pid, 'SIGKILL')
      } finally {
        killSpy.mockRestore()
      }
      const done = await finishedEvent(runId, 2000)
      expect(done.exitCode).toBeNull()
      killActiveRun() // after the run: nothing alive, no throw
    }
  )

  it('rejects a run when the project changes during validation', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-other-'))
    vi.mocked(listedFiles).mockImplementationOnce(async (files: unknown[]) => {
      appState.projectPath = other
      return { projectPath: other, layout: {} as never, files: files as string[] }
    })
    try {
      const result = await startRun(
        { scope: { kind: 'files', files: ['spec/a_spec.rb'] }, rubyCommand: 'ruby' },
        deps
      )
      expect(result).toHaveProperty('error')
      expect(deps.spawnCommand).not.toHaveBeenCalled()
      expect(
        await startRun(ALL, { ...deps, ensureBundle: async () => ({ ok: true }) })
      ).toHaveProperty('runId')
      const active = getActiveRun()!
      await finishedEvent(active.runId)
    } finally {
      appState.projectPath = project
      fs.rmSync(other, { recursive: true, force: true })
    }
  })

  describe('headed', () => {
    const inherited = { HEADLESS: process.env.HEADLESS, SHOW: process.env.RAIDER_SHOW_BROWSER }
    beforeEach(() => {
      process.env.HEADLESS = 'inherited'
      process.env.RAIDER_SHOW_BROWSER = 'inherited'
    })
    afterEach(() => {
      if (inherited.HEADLESS === undefined) delete process.env.HEADLESS
      else process.env.HEADLESS = inherited.HEADLESS
      if (inherited.SHOW === undefined) delete process.env.RAIDER_SHOW_BROWSER
      else process.env.RAIDER_SHOW_BROWSER = inherited.SHOW
    })
    const envOf = async (request: RunRequest): Promise<NodeJS.ProcessEnv> => {
      script = { steps: [], exitCode: 0 }
      await finishedEvent(await run(request))
      return deps.spawnCommand.mock.calls[0][2]
    }

    it('false sets HEADLESS=true and drops an inherited RAIDER_SHOW_BROWSER', async () => {
      const env = await envOf({ ...ALL, headed: false })
      expect(env.HEADLESS).toBe('true')
      expect(env).not.toHaveProperty('RAIDER_SHOW_BROWSER')
    })

    it('true sets RAIDER_SHOW_BROWSER=1 and drops an inherited HEADLESS', async () => {
      const env = await envOf({ ...ALL, headed: true })
      expect(env.RAIDER_SHOW_BROWSER).toBe('1')
      expect(env).not.toHaveProperty('HEADLESS')
    })

    it('unset passes both inherited values unchanged', async () => {
      const env = await envOf(ALL)
      expect(env.HEADLESS).toBe('inherited')
      expect(env.RAIDER_SHOW_BROWSER).toBe('inherited')
    })

    it.each(['yes', 1, null, 'true'])('rejects headed %s without spawning', async (bad) => {
      expect(await startRun({ ...ALL, headed: bad } as unknown as RunRequest, deps)).toHaveProperty(
        'error'
      )
      expect(deps.spawnCommand).not.toHaveBeenCalled()
      expect(events).toEqual([])
    })
  })

  it('refuses when the project is not the one the caller expected', async () => {
    expect(await startRun(ALL, deps, path.join(project, 'other'))).toEqual({
      error: 'The project changed, so the tests were not run.'
    })
    expect(deps.spawnCommand).not.toHaveBeenCalled()
    expect(await startRun(ALL, deps, project)).toHaveProperty('runId')
  })

  describe('running.json', () => {
    let dir: string
    let file: string
    const DEAD = 4_000_000
    const readFile = (): Record<string, unknown> => JSON.parse(fs.readFileSync(file, 'utf8'))
    const writeFile = (data: object): void => fs.writeFileSync(file, JSON.stringify(data))
    const withRules = (): void => fs.writeFileSync(path.join(dir, 'schedules.yml'), '')

    beforeEach(() => {
      dir = path.join(project, '.raider', 'schedules')
      file = path.join(dir, 'running.json')
      fs.mkdirSync(dir, { recursive: true })
    })

    it('refuses a run while a live scheduled run holds it, and spawns nothing', async () => {
      // The parent process: alive, not ours
      writeFile({ pid: process.ppid, name: 'nightly', run_id: 'abc', started_at: 'x' })
      expect(await startRun(ALL, deps)).toEqual({ error: 'scheduleBusy', name: 'nightly' })
      expect(deps.spawnCommand).not.toHaveBeenCalled()
      expect(events).toEqual([])
      // Also without schedules.yml, and for any scope
      withRules()
      expect(
        await startRun({ scope: { kind: 'tags', tags: ['smoke'] }, rubyCommand: 'ruby' }, deps)
      ).toEqual({ error: 'scheduleBusy', name: 'nightly' })
      expect(readFile().run_id).toBe('abc')
    })

    it('writes nothing in a project without schedules.yml', async () => {
      script = { steps: [], hang: true }
      const runId = await run()
      await waitFor(() => events.find((e) => e.type === 'run:phase' && e.phase === 'booting'))
      expect(fs.existsSync(file)).toBe(false)
      await cancelRun(runId)
      await finishedEvent(runId)
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
      'refuses with runningWriteFailed when running.json cannot be written, and spawns nothing',
      async () => {
        withRules()
        fs.chmodSync(dir, 0o500)
        try {
          expect(await startRun(ALL, deps)).toEqual({ error: 'runningWriteFailed' })
        } finally {
          fs.chmodSync(dir, 0o700)
        }
        expect(deps.spawnCommand).not.toHaveBeenCalled()
        expect(events).toEqual([])
        expect(await startRun(ALL, deps)).toHaveProperty('runId')
      }
    )

    it('runs when the volume has no hard links (link fails with EPERM)', async () => {
      withRules()
      const link = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      })
      try {
        script = { steps: [{ event: plan('t1') }, { delay: 300 }], exitCode: 0 }
        const runId = await run()
        expect(readFile()).toMatchObject({ pid: process.pid, name: 'desktop' })
        await finishedEvent(runId)
        expect(fs.existsSync(file)).toBe(false)
      } finally {
        link.mockRestore()
      }
    })

    it('holds it during the run and removes it when the run finishes', async () => {
      withRules()
      writeFile({ pid: DEAD, name: 'nightly', run_id: 'stale' })
      script = { steps: [{ event: plan('t1') }, { delay: 300 }], exitCode: 0 }
      const runId = await run()
      expect(readFile()).toMatchObject({ pid: process.pid, name: 'desktop' })
      await finishedEvent(runId)
      expect(fs.existsSync(file)).toBe(false)
    })

    it.skipIf(process.platform === 'win32')(
      'keeps it until a cancelled run has exited, then removes it',
      async () => {
        withRules()
        // Ignores SIGINT: still running until the grace period's SIGKILL
        script = { steps: [{ event: plan('t1') }], hang: true, ignoreSigint: true }
        const runId = await run()
        await waitFor(() => events.find((e) => e.type === 'run:planned'))
        expect(fs.existsSync(file)).toBe(true)
        await cancelRun(runId)
        expect(fs.existsSync(file)).toBe(true)
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(fs.existsSync(file)).toBe(true)
        await finishedEvent(runId)
        expect(fs.existsSync(file)).toBe(false)
      }
    )

    it('removes it when a run is cancelled before anything was spawned', async () => {
      withRules()
      let finishInstall!: () => void
      deps.ensureBundle = (): Promise<{ ok: boolean }> =>
        new Promise((resolve) => (finishInstall = (): void => resolve({ ok: true })))
      const runId = await run()
      expect(fs.existsSync(file)).toBe(true)
      await cancelRun(runId)
      expect(fs.existsSync(file)).toBe(false)
      finishInstall()
      await finishedEvent(runId)
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('removes it when a run ends before spawning (bundle install failed)', async () => {
      withRules()
      deps.ensureBundle = async (): Promise<{ ok: boolean; error?: string }> => ({
        ok: false,
        error: 'nope'
      })
      await finishedEvent(await run())
      expect(fs.existsSync(file)).toBe(false)
    })

    it('removes it on quit while the bundle is still installing (no child yet)', async () => {
      withRules()
      let finishInstall!: () => void
      deps.ensureBundle = (): Promise<{ ok: boolean }> =>
        new Promise((resolve) => (finishInstall = (): void => resolve({ ok: true })))
      const runId = await run()
      expect(fs.existsSync(file)).toBe(true)
      killActiveRun()
      expect(fs.existsSync(file)).toBe(false)
      await cancelRun(runId)
      finishInstall()
      await finishedEvent(runId)
    })

    it.skipIf(process.platform === 'win32')('removes it on quit during a run', async () => {
      withRules()
      script = { steps: [{ event: plan('t1') }], hang: true }
      const runId = await run()
      await waitFor(() => events.find((e) => e.type === 'run:planned'))
      killActiveRun()
      expect(fs.existsSync(file)).toBe(false)
      await finishedEvent(runId)
    })

    it.skipIf(process.platform === 'win32')(
      'keeps a running.json that another run wrote over it, at every exit',
      async () => {
        withRules()
        const theirs = { pid: DEAD, name: 'nightly', run_id: 'theirs' }
        // finish
        script = { steps: [{ delay: 300 }], exitCode: 0 }
        let runId = await run()
        writeFile(theirs)
        await finishedEvent(runId)
        expect(readFile().run_id).toBe('theirs')
        // cancel
        script = { steps: [{ event: plan('t1') }], hang: true }
        runId = await run()
        await waitFor(() => events.find((e) => e.type === 'run:planned' && e.runId === runId))
        writeFile(theirs)
        await cancelRun(runId)
        await finishedEvent(runId)
        expect(readFile().run_id).toBe('theirs')
        // quit
        runId = await run()
        await waitFor(() => events.find((e) => e.type === 'run:planned' && e.runId === runId))
        writeFile(theirs)
        killActiveRun()
        await finishedEvent(runId)
        expect(readFile().run_id).toBe('theirs')
      }
    )
  })

  describe('mobile projects', () => {
    const MOBILE: ProjectLayout = {
      ...LAYOUT,
      automation: 'appium',
      recordable: false,
      unsupportedReason: 'mobile'
    }
    const missing: MobileCheck[] = [
      { id: 'appium', ok: false, detail: '', problem: 'notInstalled' }
    ]

    it('waits for a project switch, then checks the mobile project it lands on', async () => {
      let settle!: () => void
      activation = new Promise<void>((resolve) => (settle = resolve))
      appState.layout = LAYOUT
      deps.prepareMobile = vi.fn(async () => ({ ready: false as const, checks: missing }))
      const pending = startRun(ALL, deps)
      // Main still holds the previous web project while the switch is in flight
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(deps.prepareMobile).not.toHaveBeenCalled()
      appState.layout = MOBILE
      settle()
      activation = Promise.resolve()
      expect(await pending).toEqual({ error: 'mobileNotReady', checks: missing })
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('says what is missing, starts nothing and stays free for the next run', async () => {
      appState.layout = MOBILE
      deps.prepareMobile = vi.fn(async () => ({ ready: false as const, checks: missing }))
      expect(await startRun(ALL, deps)).toEqual({ error: 'mobileNotReady', checks: missing })
      expect(deps.prepareMobile).toHaveBeenCalledWith(project, { skip: false })
      expect(deps.spawnCommand).not.toHaveBeenCalled()
      expect(events).toEqual([])
      deps.prepareMobile = vi.fn(async () => ({ ready: true as const }))
      await finishedEvent(await run())
    })

    it('runs when ready, one test at a time and without the website options', async () => {
      appState.layout = MOBILE
      deps.prepareMobile = vi.fn(async () => ({ ready: true as const }))
      const id = await run({
        ...ALL,
        workers: 4,
        headed: true,
        loginState: 'refresh',
        quarantinedFails: true
      })
      expect(ofRun(id)[0]).toMatchObject({ type: 'run:started', workers: 1 })
      expect(getActiveRun()?.request).not.toMatchObject({ headed: true })
      expect(getActiveRun()?.request.loginState).toBeUndefined()
      await finishedEvent(id)
    })

    it("puts the run's Appium away once, after the run and when it didn't start", async () => {
      appState.layout = MOBILE
      const endMobile = vi.fn(async () => {})
      deps.endMobile = endMobile
      deps.prepareMobile = vi.fn(async () => ({ ready: true as const }))
      const id = await run()
      expect(endMobile).not.toHaveBeenCalled()
      await finishedEvent(id)
      await vi.waitFor(() => expect(endMobile).toHaveBeenCalledTimes(1))
      deps.prepareMobile = vi.fn(async () => {
        appState.projectPath = '/another'
        return { ready: true as const }
      })
      expect(await startRun(ALL, deps)).toHaveProperty('error')
      expect(endMobile).toHaveBeenCalledTimes(2)
      appState.projectPath = project
      appState.layout = LAYOUT
      await finishedEvent(await run())
      expect(endMobile).toHaveBeenCalledTimes(2)
    })

    it('says that it is for a run, so that it can only be on the chosen device', async () => {
      appState.layout = MOBILE
      mobile.endRunAppium.mockClear()
      mobile.ensureReady.mockResolvedValue({ ready: true })
      delete deps.prepareMobile
      delete deps.endMobile
      await finishedEvent(await run())
      expect(mobile.ensureReady).toHaveBeenCalledWith(project, { skip: false, forRun: true })
      await vi.waitFor(() => expect(mobile.endRunAppium).toHaveBeenCalledTimes(1))
    })

    it('does not run when the check itself fails, not even with Run anyway', async () => {
      // Then it isn't known which phone the tests would use
      appState.layout = MOBILE
      deps.prepareMobile = vi.fn(async () => {
        throw new Error('EACCES')
      })
      const answer = await startRun({ ...ALL, skipMobileCheck: true }, deps)
      expect(answer).toEqual({ error: "Couldn't check this project." })
      expect(deps.prepareMobile).toHaveBeenCalledWith(project, { skip: true })
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('says why the phone could not be started, or that it was cancelled', async () => {
      appState.layout = MOBILE
      deps.prepareMobile = vi.fn(async () => ({ ready: false as const, error: 'cancelled' as const }))
      expect(await startRun(ALL, deps)).toEqual({ error: 'mobileNotStarted', reason: 'cancelled' })
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('says which connected devices the tests could run on', async () => {
      appState.layout = MOBILE
      const devices = ['R58M']
      deps.prepareMobile = vi.fn(async () => ({
        ready: false as const,
        error: 'otherPhone' as const,
        devices
      }))
      const answer = { error: 'mobileNotStarted', reason: 'otherPhone', devices }
      expect(await startRun(ALL, deps)).toEqual(answer)
    })

    it('does not run when a project switch began while the phone was starting', async () => {
      appState.layout = MOBILE
      let settle!: () => void
      deps.prepareMobile = vi.fn(async () => {
        activation = new Promise<void>((resolve) => (settle = resolve))
        setTimeout(() => {
          appState.projectPath = '/another'
          settle()
        }, 10)
        return { ready: true as const }
      })
      expect(await startRun(ALL, deps)).toHaveProperty('error')
      activation = Promise.resolve()
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('refuses a run anyway option that is not a boolean', async () => {
      appState.layout = MOBILE
      const request = { ...ALL, skipMobileCheck: 'yes' } as unknown as RunRequest
      expect(await startRun(request, deps)).toHaveProperty('error')
      expect(deps.spawnCommand).not.toHaveBeenCalled()
    })

    it('says the project could not be checked when the check fails', async () => {
      appState.layout = MOBILE
      deps.prepareMobile = vi.fn(async () => {
        throw new Error('EACCES')
      })
      expect(await startRun(ALL, deps)).toEqual({ error: "Couldn't check this project." })
    })

    it('never checks a web project', async () => {
      appState.layout = LAYOUT
      deps.prepareMobile = vi.fn(async () => ({ ready: false as const, checks: missing }))
      await finishedEvent(await run())
      expect(deps.prepareMobile).not.toHaveBeenCalled()
    })
  })
})
