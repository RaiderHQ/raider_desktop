import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import type {
  ActiveRun,
  RunCounts,
  RunEvent,
  RunRequest,
  RunScope,
  StartRunResult
} from '@shared/types/runEvents'
import { appState } from '../appState'
import { activationSettled } from '../project/setActiveProject'
import { NOT_CHECKED } from '../mobile/checkMobileReady'
import { endRunAppium } from '../mobile/appiumServer'
import {
  checkFirst,
  ensureReady,
  type PrepareOptions,
  type PrepareResult
} from '../mobile/ensureReady'
import { isPhoneRecording } from '../mobile/recorder/active'
import { checkPackages, type PackagesCheck } from '../ruby/checkPackages'
import bundleInstall, { type InstallWatch } from '../ruby/bundleInstall'
import { pushToLongship } from '../longship/pushToLongship'
import { buildShellCommand } from '../../utils/shellCommand'
import { isValidRubyCommand } from '../../utils/rubyCommand'
import { safeError, safeWarn } from '../../utils/safeLog'
import { buildRunCommand, validateTags } from './runCommand'
import { listedFiles } from '../tests/projectTestIpc'
import { clampWorkers, runDefaults } from './runDefaults'
import { reporterVersion, supportsLiveEvents } from './reporterVersion'
import { EventTail } from './eventTail'
import { Translator } from './translate'
import { RunSession } from './runSession'
import { outputMask } from './outputMask'
import { OutputPrefixParser } from './outputPrefix'
import { interruptTree, killTree } from './stopChild'
import { acquireRunning, releaseRunning, type RunningLock } from '../schedules/runningFile'

export interface RunnerDeps {
  send(e: RunEvent): void
  spawnCommand(cmd: string, cwd: string, env: NodeJS.ProcessEnv): ChildProcess
  /** Each run's events go to <tempRoot>/<runId>. */
  tempRoot: string
  /** Whether the project's packages are all there; installs nothing */
  checkPackages(projectPath: string, rubyCommand: string): Promise<PackagesCheck>
  /** Installs them. Only launch calls it, and only with a yes to what the check found */
  installPackages(
    projectPath: string,
    rubyCommand: string,
    watch: InstallWatch
  ): Promise<{ success: boolean; error?: string }>
  /** Checks a mobile project, and starts Appium and its device when they aren't running. */
  prepareMobile(projectPath: string, options: PrepareOptions): Promise<PrepareResult>
  /** After a mobile run, or when it didn't start after all */
  endMobile(): Promise<void>
  /** How long a cancelled run gets after SIGINT before SIGKILL. */
  graceMs: number
}

const POLL_MS = 50
/** Shown when a project locks a ruby_raider below 4.0; the Tests tab offers the update. */
export const GEM_TOO_OLD =
  'This project uses a ruby_raider older than 4.0. Change its Gemfile pin to ~> 4.0 and run bundle update ruby_raider, or use Update ruby_raider on the Tests tab.'
const LOCATION = /^(.+):(\d+)$/

interface Active {
  runId: string
  session: RunSession
  /** What a cancel or a quit has to stop: the install, then the tests */
  child: ChildProcess | null
  /** Ends the wait for the packages check, which can hang */
  stopCheck: () => void
  cancelled: boolean
  /** Set once the process has closed: a cancel after that has nothing to stop. */
  exited: boolean
  done: boolean
  killTimer: NodeJS.Timeout | null
  graceMs: number
  /** Descendants seen when the cancel's SIGINT went out; killed too even if reparented. */
  cancelPids: number[]
  /** This run's .raider/schedules/running.json, removed at every exit; null when none was written. */
  running: RunningLock | null
  /** What has to be put away after a mobile run */
  release: () => void
}

/** The current or last run; one per app. */
let current: Active | null = null
/** Set synchronously while a start is validating, so a second call can't slip in. */
let starting = false
/** The app was asked to quit during that start; the next one resets it, as a quit can be called off. */
let quitAsked = false
let lastRunDir: string | null = null
/**
 * What the last run asked before installing: the run to start after a yes, and the check's
 * key, which is what the yes is for. Any later run drops it.
 */
let question: { id: string; key: string; projectPath: string; request: RunRequest } | null = null

function defaultDeps(): RunnerDeps {
  return {
    send: (e): void => {
      const win = appState.mainWindow
      if (win && !win.isDestroyed()) win.webContents.send('run-event', e)
    },
    spawnCommand: (cmd, cwd, env) =>
      spawn(cmd, { shell: true, cwd, env, detached: process.platform !== 'win32' }),
    tempRoot: path.join(app.getPath('temp'), 'raider-runs'),
    checkPackages,
    installPackages: bundleInstall,
    prepareMobile: (projectPath, options) => ensureReady(projectPath, { ...options, forRun: true }),
    endMobile: endRunAppium,
    graceMs: 10_000
  }
}

/** PATH without node_modules/.bin, so it can't shadow the project's Ruby tools. */
function cleanPath(): string {
  return (process.env.PATH || '')
    .split(path.delimiter)
    .filter((p) => !p.includes(path.join('node_modules', '.bin')))
    .join(path.delimiter)
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const nonEmptyStrings = (value: unknown, what: string): string[] => {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`No ${what} were given.`)
  if (!value.every((v) => typeof v === 'string')) throw new Error(`The ${what} are not valid.`)
  return value
}

/** Checks the (untrusted) request; only listed project tests and safe tags may run. */
async function validate(request: unknown): Promise<RunRequest> {
  if (typeof request !== 'object' || request === null) throw new Error('No run request was given.')
  const { scope, rubyCommand, loginState, headed, skipMobileCheck } = request as RunRequest
  if (!isValidRubyCommand(rubyCommand)) {
    throw new Error('The Ruby command is not valid, so the tests were not run.')
  }
  if (loginState !== undefined && loginState !== 'off' && loginState !== 'refresh') {
    throw new Error('The login option is not valid, so the tests were not run.')
  }
  if (headed !== undefined && typeof headed !== 'boolean') {
    throw new Error('The show the browser option is not valid, so the tests were not run.')
  }
  if (skipMobileCheck !== undefined && typeof skipMobileCheck !== 'boolean') {
    throw new Error('The run anyway option is not valid, so the tests were not run.')
  }
  if (typeof scope !== 'object' || scope === null) throw new Error('No run scope was given.')
  const s = scope as RunScope
  switch (s.kind) {
    case 'all':
      break
    case 'files':
      await listedFiles(nonEmptyStrings(s.files, 'files'))
      break
    case 'locations':
      await listedFiles(
        nonEmptyStrings(s.locations, 'locations').map((location) => {
          const match = LOCATION.exec(location)
          if (!match) throw new Error(`Not a test location: ${location}`)
          return match[1]
        })
      )
      break
    case 'tags':
      validateTags(nonEmptyStrings(s.tags, 'tags'))
      break
    default:
      throw new Error('Unknown run scope.')
  }
  return request as RunRequest
}

type ResultFile = { shard: boolean; finished: number; statuses: unknown[] }

/**
 * Degraded-mode counts from raider-results: run.json, or the run-<n>.json shards when
 * they are newer, keeping only files that finished after `since`.
 */
async function resultCounts(projectPath: string, since: number): Promise<RunCounts | undefined> {
  const dir = path.join(projectPath, 'raider-results')
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return undefined
  }
  const files: ResultFile[] = []
  for (const name of names) {
    const shard = /^run-\d+\.json$/.test(name)
    if (!shard && name !== 'run.json') continue
    try {
      const data = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'))
      const finished = Date.parse(data?.run?.finished_at)
      if (!(finished >= since)) continue
      const results: unknown[] = Array.isArray(data?.results) ? data.results : []
      files.push({
        shard,
        finished,
        statuses: results.map((r) => (r as { status?: unknown })?.status)
      })
    } catch {
      // unreadable or partial file: not counted
    }
  }
  const single = files.find((f) => !f.shard)
  const shards = files.filter((f) => f.shard)
  const newestShard = Math.max(-Infinity, ...shards.map((f) => f.finished))
  const chosen = single && newestShard <= single.finished ? [single] : shards
  if (chosen.length === 0) return undefined

  const counts: RunCounts = {
    total: 0,
    passed: 0,
    failed: 0,
    quarantined: 0,
    pending: 0,
    skipped: 0
  }
  for (const status of chosen.flatMap((f) => f.statuses)) {
    counts.total += 1
    if (
      status === 'passed' ||
      status === 'failed' ||
      status === 'quarantined' ||
      status === 'pending'
    ) {
      counts[status] += 1
    } else counts.skipped += 1
  }
  return counts
}

/**
 * False only when the Gemfile.lock says so: before a new project's first install no version is
 * known, and the panel would ask to update a reporter that isn't there yet.
 */
async function readLiveEvents(projectPath: string): Promise<boolean> {
  const lock = await fs.readFile(path.join(projectPath, 'Gemfile.lock'), 'utf8').catch(() => null)
  return lock === null || supportsLiveEvents(reporterVersion(lock))
}

/** Removes the run's running.json (if still its own); safe to call at every exit. */
function releaseActive(active: Active): void {
  const running = active.running
  active.running = null
  if (running) releaseRunning(running)
}

/** The run is over: free the slot and the shared run signal. */
function settle(active: Active): void {
  active.done = true
  releaseActive(active)
  active.release()
}

/** One phone runs one test at a time, and saved logins and showing the browser are for websites. */
function mobileRequest({
  scope,
  rubyCommand,
  quarantinedFails,
  skipMobileCheck
}: RunRequest): RunRequest {
  return { scope, rubyCommand, quarantinedFails, skipMobileCheck }
}

const PROJECT_CHANGED = 'The project changed, so the tests were not run.'
const stopIfQuitting = (): void => {
  if (quitAsked) throw new Error('Raider was closing, so the tests were not run.')
}

/**
 * Starts a live run of the active project's tests. Resolves with the runId once
 * `run:started` is sent; the packages check, spawn and events continue in the background.
 * `expectedProject` (main callers): refuse unless the active project is that one.
 */
export async function startRun(
  request: RunRequest,
  overrides: Partial<RunnerDeps> = {},
  expectedProject?: string
): Promise<StartRunResult> {
  return begin(request, overrides, expectedProject)
}

/**
 * The yes to the question of a run that ended for want of packages: runs the same tests
 * again, and this time what was asked about may be installed. Nothing else in the app gives
 * a run that permission. If the packages or the folder changed since, that run asks again.
 */
export async function installRunPackages(
  questionId: unknown,
  overrides: Partial<RunnerDeps> = {}
): Promise<StartRunResult> {
  const asked = question
  if (!asked || asked.id !== questionId) return { error: 'packagesAsked' }
  return begin(asked.request, overrides, asked.projectPath, asked.key)
}

/** Whether everything is there, or what is missing is exactly what a yes was given to */
const mayGoOn = (check: PackagesCheck, allowed?: string): boolean =>
  check.state === 'ready' || (check.state === 'missing' && check.missing.key === allowed)

/** `allowed`: the key of the missing packages that may be installed; without one, none may. */
async function begin(
  request: RunRequest,
  overrides: Partial<RunnerDeps>,
  expectedProject?: string,
  allowed?: string
): Promise<StartRunResult> {
  if (isRunActive()) return { error: 'busy' }
  // The phone does one thing at a time
  if (isPhoneRecording()) return { error: 'recording' }
  starting = true
  quitAsked = false
  let running: RunningLock | null = null
  let release = (): void => {}
  let iphone: string | undefined
  try {
    // A run asked for during a project switch waits for it, so it never runs the previous project
    await activationSettled()
    const projectPath = appState.projectPath
    if (!projectPath) throw new Error('No project is open.')
    if (expectedProject !== undefined && projectPath !== expectedProject)
      throw new Error(PROJECT_CHANGED)
    if (appState.layout?.runtimeSupported === false) throw new Error(GEM_TOO_OLD)
    const deps = { ...defaultDeps(), ...overrides }
    const mobile = appState.layout?.automation === 'appium'
    const checked = await validate(request)
    const valid = mobile ? mobileRequest(checked) : checked
    // Asked before anything is started for the phone, which can take minutes
    const found = mobile
      ? await checkFirst(() => deps.checkPackages(projectPath, valid.rubyCommand))
      : undefined
    if (found === null) return { error: 'mobileNotStarted', reason: 'cancelled' }
    stopIfQuitting()
    // A check that ends the run: with a question, or with why it failed
    const ending = found && !mayGoOn(found, allowed) ? found : undefined
    if (mobile && !ending) {
      release = (): void =>
        void deps
          .endMobile()
          .catch((error: unknown) => safeWarn('Stopping Appium failed:', message(error)))
      const result = await deps
        .prepareMobile(projectPath, { skip: valid.skipMobileCheck === true })
        .catch((error: unknown): never => {
          safeError('Checking the mobile project failed:', error)
          // With Run anyway too: what is left then is not knowing which phone the tests would use
          throw new Error(NOT_CHECKED)
        })
      if (!result.ready) {
        return 'checks' in result
          ? {
              error: 'mobileNotReady',
              checks: result.checks,
              ...(result.iphone && { iphone: true as const })
            }
          : {
              error: 'mobileNotStarted',
              reason: result.error,
              ...(result.devices && { devices: result.devices }),
              ...(result.reason && {
                iphone: { reason: result.reason, iphone: result.iphone ?? {} }
              })
            }
      }
      if (result.iphone) iphone = result.udid
    }
    // Getting a phone ready can take minutes: a switch may be on its way by now
    await activationSettled()
    // The files were checked against the project open now; run only if it's still the same one
    if (appState.projectPath !== projectPath) throw new Error(PROJECT_CHANGED)
    const { command, workers } = buildRunCommand({
      scope: valid.scope,
      workers: clampWorkers(valid.workers, runDefaults().maxWorkers),
      rubyCommand: valid.rubyCommand
    })
    const liveEvents = await readLiveEvents(projectPath)

    // A scheduled run (the gem's wrapper) may hold the project; else this run says it holds it
    const claim = acquireRunning(projectPath)
    if (!claim.ok) {
      if ('writeFailed' in claim) return { error: 'runningWriteFailed' }
      return claim.name === undefined
        ? { error: 'scheduleBusy' }
        : { error: 'scheduleBusy', name: claim.name }
    }
    running = claim.lock

    if (lastRunDir) await fs.rm(lastRunDir, { recursive: true, force: true }).catch(() => {})
    lastRunDir = null
    // Nothing is awaited from here until killActiveRun can find the run
    stopIfQuitting()

    const runId = randomUUID()
    const session = new RunSession({
      runId,
      request: valid,
      projectPath,
      workers,
      liveEvents,
      emit: (e): void => {
        try {
          deps.send(e)
        } catch (error) {
          safeWarn('Could not send a run event:', message(error))
        }
      }
    })
    const active: Active = {
      runId,
      session,
      child: null,
      stopCheck: () => {},
      cancelled: false,
      exited: false,
      done: false,
      killTimer: null,
      graceMs: deps.graceMs,
      cancelPids: [],
      running,
      release
    }
    current = active
    question = null
    session.start()
    void launch(active, deps, {
      projectPath,
      command,
      workers,
      liveEvents,
      request: valid,
      allowed,
      ending,
      iphone,
      rubyCommand: valid.rubyCommand,
      loginState: valid.loginState,
      headed: valid.headed
    })
    // Owned by the run now: its exits release it
    running = null
    release = (): void => {}
    return { runId }
  } catch (error) {
    if (running) releaseRunning(running)
    return { error: message(error) }
  } finally {
    release()
    starting = false
  }
}

async function launch(
  active: Active,
  deps: RunnerDeps,
  run: {
    projectPath: string
    command: string
    workers: number
    liveEvents: boolean
    request: RunRequest
    allowed?: string
    /** The check that already ended this run */
    ending?: PackagesCheck
    /** The real iPhone it is on */
    iphone?: string
    rubyCommand: string
    loginState?: RunRequest['loginState']
    headed?: boolean
  }
): Promise<void> {
  const { session, runId } = active
  const startedAt = Date.now()
  const finishEarly = (exitCode: number | null): void => {
    clearKillTimer(active)
    try {
      session.finish(exitCode)
    } finally {
      settle(active)
    }
  }

  try {
    const stopped = new Promise<null>((resolve) => (active.stopCheck = (): void => resolve(null)))
    const packages =
      run.ending ??
      (await Promise.race([deps.checkPackages(run.projectPath, run.rubyCommand), stopped]))
    if (active.cancelled || !packages) return finishEarly(null)
    if (packages.state === 'failed') {
      session.output('stderr', `Raider couldn't check this project's packages: ${packages.error}\n`)
      return finishEarly(null)
    }
    if (packages.state === 'missing') {
      const { key, ...missing } = packages.missing
      if (!mayGoOn(packages, run.allowed)) {
        const id = randomUUID()
        question = { id, key, projectPath: run.projectPath, request: run.request }
        try {
          session.finishNeedingPackages({ id, ...missing })
        } finally {
          settle(active)
        }
        return
      }
      session.phase('installing')
      const installed = await deps.installPackages(run.projectPath, run.rubyCommand, {
        cancelled: () => active.cancelled,
        started: (child) => {
          active.child = child
          child.once('close', () => (active.child = null))
        }
      })
      if (active.cancelled) return finishEarly(null)
      if (!installed.success) {
        session.output(
          'stderr',
          `Raider couldn't install the packages: ${installed.error ?? 'unknown error'}\n`
        )
        return finishEarly(null)
      }
    }
    // An install may have written the Gemfile.lock; run:started keeps the first read
    // (it went out before the install), but the run.json fallback decision uses this one
    run.liveEvents = await readLiveEvents(run.projectPath)
    if (active.cancelled) return finishEarly(null)

    const dir = path.join(deps.tempRoot, runId)
    lastRunDir = dir
    // Owner-only: other local users must not read or plant event files
    await fs.mkdir(deps.tempRoot, { recursive: true, mode: 0o700 })
    await fs.chmod(deps.tempRoot, 0o700).catch(() => {})
    await fs.mkdir(dir, { mode: 0o700 })
    if (active.cancelled) return finishEarly(null)

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: cleanPath(),
      RUBYOPT: [process.env.RUBYOPT, '-EUTF-8'].filter(Boolean).join(' '),
      RAIDER_EVENTS_DIR: dir
    }
    // Never inherit a login mode from the app's own environment
    if (run.loginState) env.RAIDER_LOGIN_STATE = run.loginState
    else delete env.RAIDER_LOGIN_STATE
    // Show the browser per run: the gem drops --headless on RAIDER_SHOW_BROWSER
    if (run.headed === false) {
      env.HEADLESS = 'true'
      delete env.RAIDER_SHOW_BROWSER
    } else if (run.headed === true) {
      env.RAIDER_SHOW_BROWSER = '1'
      delete env.HEADLESS
    }
    if (run.iphone) {
      // It would show whatever else is open on somebody's own phone
      env.VIDEO = 'off'
      // These would send the tests to another device or app than the one that was prepared
      for (const name of ['APP_PATH', 'RAIDER_PLATFORM']) delete env[name]
      env.RAIDER_UDID = run.iphone
    }
    const child = deps.spawnCommand(
      buildShellCommand(run.projectPath, run.command),
      run.projectPath,
      env
    )
    active.child = child
    session.phase('booting')

    let warned = false
    const onBadLine = (): void => {
      if (warned) return
      warned = true
      safeWarn(`Run ${runId}: skipped malformed or unsupported reporter event lines.`)
    }
    const parallel = run.workers > 1
    const translator = new Translator(runId, parallel, onBadLine)
    const tail = new EventTail(
      dir,
      (worker, line) => session.apply(translator.translate(worker, line)),
      onBadLine
    )

    // Only a parallel run's output carries "[TEST GROUP n]" prefixes
    const parsers = parallel
      ? { stdout: new OutputPrefixParser(), stderr: new OutputPrefixParser() }
      : null
    const mask = outputMask((...printed) => session.output(...printed))
    const onOutput = (stream: 'stdout' | 'stderr', chunk: string): void => {
      if (!parsers) return mask.push(stream, chunk)
      for (const { worker, text } of parsers[stream].push(chunk))
        mask.push(stream, text, worker)
    }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => onOutput('stdout', chunk))
    child.stderr?.on('data', (chunk: string) => onOutput('stderr', chunk))

    const timer = setInterval(() => {
      void tail.poll()
      session.flushOutput()
    }, POLL_MS)

    let closing = false
    const close = async (exitCode: number | null): Promise<void> => {
      active.exited = true
      if (closing) return
      closing = true
      clearInterval(timer)
      clearKillTimer(active)
      let fallback: RunCounts | undefined
      try {
        await tail.poll()
        if (parsers) {
          for (const stream of ['stdout', 'stderr'] as const) {
            for (const { worker, text } of parsers[stream].flush())
              mask.push(stream, text, worker)
          }
        }
        mask.flush()
        // Degraded mode, or live mode that never saw a plan (formatter not loaded): count
        // from run.json. Its finished_at may have only second precision, so compare from
        // the start's second
        if (!run.liveEvents || !session.hasPlan()) {
          fallback = await resultCounts(run.projectPath, Math.floor(startedAt / 1000) * 1000)
        }
      } catch (error) {
        session.output('stderr', `${message(error)}\n`)
      } finally {
        // Always finish and free the slot, whatever failed above
        try {
          session.finish(exitCode, fallback)
        } finally {
          settle(active)
        }
      }

      const events = session.snapshot().events
      const finished = events[events.length - 1]
      const status = finished?.type === 'run:finished' ? finished.status : 'errored'
      const stdout = events
        .map((e) => (e.type === 'run:output' && e.stream === 'stdout' ? e.chunk : ''))
        .join('')
      void pushToLongship(
        status === 'passed' || status === 'failed',
        stdout,
        Date.now() - startedAt
      )
    }

    child.on('error', (error) => {
      session.output('stderr', `${error.message}\n`)
      // Never started: 'close' may not follow
      if (child.pid === undefined) void close(null)
    })
    child.on('close', (code) => void close(code))
  } catch (error) {
    session.output('stderr', `${message(error)}\n`)
    finishEarly(null)
  }
}

function clearKillTimer(active: Active): void {
  if (active.killTimer) clearTimeout(active.killTimer)
  active.killTimer = null
}

/**
 * SIGINT to the run's process group and to descendants in other groups (chromedriver),
 * then SIGKILL to the whole tree after the grace period.
 */
export async function cancelRun(runId: string): Promise<void> {
  const active = current
  if (!active || active.runId !== runId || active.done || active.exited || active.cancelled) return
  active.cancelled = true
  active.session.requestCancel()
  const child = active.child
  if (!child) {
    // Nothing spawned, so nothing can write raider-results/: a scheduled run may start.
    // launch finishes the run as cancelled
    releaseActive(active)
    active.stopCheck()
    return
  }
  // With a child, running.json stays until it has exited (settle at close): rspec may
  // still write raider-results/ during the grace period, and an install the packages
  active.cancelPids = interruptTree(child)
  if (process.platform === 'win32') return
  active.killTimer = setTimeout(() => {
    active.killTimer = null
    // The group is gone once closed, and its pid may have been reused
    if (!active.exited && active.child) killTree(child, active.cancelPids)
  }, active.graceMs)
}

/**
 * Kills the running test process tree at once (app quit), so ruby, parallel workers,
 * chromedriver and browsers don't outlive the app. A run that has no child yet, or is still
 * being started, gets none. Synchronous, never throws.
 */
export function killActiveRun(): void {
  quitAsked = starting
  const active = current
  if (!active || active.done) return
  active.cancelled = true
  active.session.requestCancel()
  active.stopCheck()
  try {
    const pid = active.child?.pid
    if (active.exited || pid === undefined) return
    clearKillTimer(active)
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'])
      return
    }
    killTree(active.child!, active.cancelPids)
  } catch (error) {
    safeWarn('Could not stop the test run:', message(error))
  } finally {
    // Also before any child exists (the packages check): the app is quitting
    releaseActive(active)
  }
}

/** Whether a run is going on or about to start */
export const isRunActive = (): boolean => starting || (current !== null && !current.done)

/** The current or last run with its events, for a renderer that reloads. */
export function getActiveRun(): ActiveRun | null {
  return current ? current.session.snapshot() : null
}
