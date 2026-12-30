import type { IphoneProblem, MobileCheck, PrepareError } from './mobile'
import type { PackagesQuestion } from './packages'

/**
 * Live test-run contract between the main-process runner and the renderer.
 *
 * Main runs one test run at a time (per app), in the active project
 * (appState.projectPath), and streams RunEvents on the `run-event` channel.
 * Failure details (message, trace, attachments) are not in the events: once
 * `run:finished` arrives, read raider_reporter's run.json for them, joining on
 * `run:example.id` === `results[].identifier`.
 */

export type RunScope =
  | { kind: 'all' }
  /** Project-relative POSIX spec paths; each must be a project test file. */
  | { kind: 'files'; files: string[] }
  /** "spec/a_spec.rb:12" for run-one / run-line; the file part must be a project test file. */
  | { kind: 'locations'; locations: string[] }
  /** Each tag must match /^[A-Za-z0-9_:-]+$/. */
  | { kind: 'tags'; tags: string[] }

export interface RunRequest {
  scope: RunScope
  /** Worker count for a parallel run; undefined runs serially. */
  workers?: number
  /** Validated with isValidRubyCommand in main. */
  rubyCommand: string
  /** When true, a quarantined failure fails the run; default false (user setting). */
  quarantinedFails?: boolean
  /** Sets RAIDER_LOGIN_STATE for this run (off: always log in, never save; refresh: log in and save). Unset: normal reuse; an inherited RAIDER_LOGIN_STATE is removed. */
  loginState?: 'off' | 'refresh'
  /**
   * Show the browser for this run (env only; config.yml is never written). false sets
   * HEADLESS=true; true sets RAIDER_SHOW_BROWSER=1 and removes HEADLESS; unset leaves both
   * as inherited (the project's own setting).
   */
  headed?: boolean
  /** Mobile projects only: start without checking that everything the run needs is there. */
  skipMobileCheck?: boolean
}

export type ExampleStatus = 'started' | 'passed' | 'failed' | 'quarantined' | 'pending' | 'skipped'

export type RunPhase = 'installing' | 'booting' | 'running'

export interface PlannedTest {
  id: string
  file: string
  line: number | null
  description: string
  fullName: string
}

export interface RunDefaults {
  /** clamp(floor(cpus / 2), 1, 4) */
  recommendedWorkers: number
  maxWorkers: number
}

/** `needsPackages`: nothing ran, because packages are missing and nobody has said yes to installing them */
export type RunFinishedStatus = 'passed' | 'failed' | 'errored' | 'cancelled' | 'needsPackages'

export interface RunCounts {
  total: number
  passed: number
  failed: number
  quarantined: number
  pending: number
  skipped: number
}

export type RunEvent =
  | {
      type: 'run:started'
      runId: string
      startedAt: string
      scope: RunScope
      workers: number
      /**
       * False when the project's raider_reporter is older than 0.11: no phases past booting,
       * no plan, no per-test events. True without a Gemfile.lock, when that isn't known yet.
       */
      liveEvents: boolean
    }
  | {
      type: 'run:phase'
      runId: string
      /** installing only after a yes to it; booting after spawn; running on the first run:planned. */
      phase: RunPhase
    }
  | {
      type: 'run:planned'
      runId: string
      /** One per worker; in a parallel run the total grows until every worker has planned. */
      tests: PlannedTest[]
      worker?: number
    }
  | {
      type: 'run:output'
      runId: string
      stream: 'stdout' | 'stderr'
      /** Batched roughly every 50 ms. */
      chunk: string
      /** Set only when the run has more than one worker. */
      worker?: number
    }
  | {
      type: 'run:example'
      runId: string
      /** raider_reporter's identifier; equals run.json results[].identifier. */
      id: string
      /** Project-relative POSIX path, no leading "./". */
      file: string
      line: number | null
      /** The example's own description (the `it` / scenario name). */
      description: string
      fullName: string
      status: ExampleStatus
      durationMs?: number
      /**
       * 1-based. RSpec (rspec-retry) emits a single final event with the total
       * attempt count.
       */
      attempt?: number
      worker?: number
    }
  | {
      type: 'run:finished'
      runId: string
      finishedAt: string
      exitCode: number | null
      /**
       * `errored`: the process failed before or outside examples (load error, bundler, a
       * non-zero exit, crash or kill before any result arrived); run:output has why.
       */
      status: RunFinishedStatus
      counts: RunCounts
      /** True when retained output passed the ~2 MB cap and the oldest chunks were trimmed. */
      truncated?: boolean
      /** With `needsPackages`: what to ask before installRunPackages */
      packages?: PackagesQuestion
    }

/**
 * `busy`: an app run is going. `scheduleBusy`: a scheduled run holds
 * .raider/schedules/running.json (`name` when it is a valid schedule name).
 * `runningWriteFailed`: running.json could not be written, so the run did not start.
 * `mobileNotReady`: a mobile project lacks something a run needs; `checks` says what.
 * `packagesAsked`: a yes to a question that is no longer the open one.
 * `mobileNotStarted`: Appium or the phone could not be started, or the user cancelled. Else a message.
 */
export type StartRunResult =
  | { runId: string }
  | { error: 'scheduleBusy'; name?: string }
  | { error: 'runningWriteFailed' }
  | { error: 'mobileNotReady'; checks: MobileCheck[]; iphone?: true }
  /** `devices`: for otherPhone, the ids of the devices the tests could run on */
  | {
      error: 'mobileNotStarted'
      reason: PrepareError
      devices?: string[]
      iphone?: IphoneProblem
    }
  /** A phone is being recorded */
  | { error: 'recording' }
  | { error: 'packagesAsked' }
  | { error: 'busy' | string }

export interface ActiveRun {
  runId: string
  /** One run at a time per app; the project it runs in. */
  projectPath: string
  request: RunRequest
  /** Events so far (output may be coalesced). After a run finishes, the last run is kept until the next starts. */
  events: RunEvent[]
}

/** Shape of the preload API for live runs (window.api). */
export interface RunApi {
  /** Returns { error: 'busy' } while any run is active. */
  startRun: (request: RunRequest) => Promise<StartRunResult>
  /**
   * The yes to a `needsPackages` run's question, by its id: installs exactly what was asked
   * about, then runs the same tests. Main asks again if that has changed since.
   */
  installRunPackages: (questionId: string) => Promise<StartRunResult>
  cancelRun: (runId: string) => Promise<void>
  getActiveRun: () => Promise<ActiveRun | null>
  getRunDefaults: () => Promise<RunDefaults>
  /** Subscribes to the `run-event` channel; returns an unsubscribe function. */
  onRunEvent: (callback: (event: RunEvent) => void) => () => void
}
