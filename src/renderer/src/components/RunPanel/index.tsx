import React, { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { panelRoute, useRunStore } from '@foundation/Stores/runStore'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRecordedTests } from '../../hooks/useTestsList'
import { loadRaiderResults } from '@foundation/raiderResults'
import { fixInTestRoute, recordedTestForFile, stepsForFile } from '@foundation/recordedTestForFile'
import { failedStepLine, resolveFailedStep } from '../../hooks/useFailedStep'
import type { Step } from '@shared/types/step'
import { codeFailureReason, shownLine } from '@shared/failureReason'
import MobileNotReady from '@components/MobileNotReady'
import MobilePreparing from '@components/MobilePreparing'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import { markPhoneUsed, phoneUsedBefore } from '@foundation/phoneUsedBefore'
import { RunPackagesMissing } from '@components/RunPackages'
import Tooltip from '@components/Tooltip'
import Icon from '@components/Icon'
import {
  errorReason,
  runOutput,
  progress,
  type RunTestView,
  type RunView,
  type TestState
} from '@foundation/run/runModel'

interface RunPanelProps {
  routeKey: string
  onRunAgain?: () => void
  onRerunFailed?: () => void
}

type Filter = 'all' | 'failed' | 'running' | 'queued'
const FILTERS: Filter[] = ['all', 'failed', 'running', 'queued']

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium whitespace-nowrap'

const matches = (filter: Filter, state: TestState): boolean =>
  filter === 'all' ||
  (filter === 'failed' && state === 'failed') ||
  (filter === 'running' && state === 'started') ||
  (filter === 'queued' && state === 'queued')

const stateClass: Record<TestState, string> = {
  queued: 'bg-neutral-lt text-neutral-md',
  started: 'bg-neutral-lt text-neutral-dk',
  passed: 'bg-status-ok-bg text-status-ok',
  failed: 'bg-status-err-bg text-status-err',
  quarantined: 'bg-status-quarantine-bg text-status-quarantine',
  pending: 'bg-neutral-lt text-neutral-dk',
  skipped: 'bg-neutral-lt text-neutral-md'
}

/** Run again can be far below where the answer shows */
const bringIntoView = (el: HTMLElement | null): void => el?.scrollIntoView?.({ block: 'nearest' })

const formatElapsed = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

const formatDuration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`

/**
 * Why each failed test of a finished run failed, by run test id: the step of a recorded test,
 * what the message says for one written in code, or the message itself. `notAllowed` when Raider may not read the results.
 */
function useFailedStepLines(
  run: RunView | null,
  projectPath: string | null,
  mobile: boolean
): { lines: Map<string, string>; notAllowed: boolean } {
  const { t } = useTranslation()
  const tests = useRecordedTests()
  const finishedAt = run?.finished?.finishedAt
  const startedAt = run?.startedAt
  // Kept with the run it was read for: the next run never paints this one's lines
  const key =
    run && finishedAt && projectPath ? `${run.runId}\n${projectPath}\n${finishedAt}` : null
  const [shown, setShown] = useState<{
    key: string | null
    lines: Map<string, string>
    notAllowed: boolean
  }>({ key: null, lines: new Map(), notAllowed: false })

  const failed =
    run && finishedAt
      ? run.order
          .map((id) => run.tests[id])
          .filter((x) => x.state === 'failed')
          .map((x) => ({
            id: x.id,
            recorded: recordedTestForFile(tests, x.file),
            steps: stepsForFile(tests, x.file)
          }))
      : []
  const failedKey = failed.map((f) => `${f.id}=${f.recorded?.id ?? ''}`).join('\n')
  const latest = useRef({ failed, t })
  latest.current = { failed, t }

  useEffect(() => {
    if (!key || !projectPath || !failedKey || !startedAt) return
    let active = true
    let notAllowed = false
    loadRaiderResults(projectPath, window.api, (_file, _message, outside) => {
      if (outside) notAllowed = true
    })
      .then(async (rows) => {
        const next = new Map<string, string>()
        const { failed: wanted, t: translate } = latest.current
        for (const { id, recorded, steps } of wanted) {
          // A run that wrote no results leaves the last run's file: it isn't this run's failure
          const row = rows?.find(
            (r) =>
              r.identifier === id &&
              !!r.finishedAt &&
              Date.parse(r.finishedAt) >= Date.parse(startedAt)
          )
          if (!row) continue
          if (!recorded) {
            const { failure } = row
            if (!failure) continue
            const why = codeFailureReason(failure, mobile)
            const line = why
              ? translate(why.key, why.params)
              : (shownLine(failure, { step: null, steps }) ?? translate('failedStep.messageHidden'))
            if (line) next.set(id, line)
            continue
          }
          const line = failedStepLine(
            translate,
            await resolveFailedStep(projectPath, recorded, row)
          )
          if (line) next.set(id, line)
        }
        if (active) setShown({ key, lines: next, notAllowed })
      })
      .catch(() => {})
    return (): void => {
      active = false
    }
    // Once per finished run: an edit in between doesn't read the results again
  }, [key, failedKey, startedAt])

  return shown.key === key ? shown : { lines: new Map(), notAllowed: false }
}

const RunPanel: React.FC<RunPanelProps> = ({ routeKey, onRunAgain, onRerunFailed }) => {
  const { t } = useTranslation()
  const run = useRunStore((s) => s.run)
  const origin = useRunStore((s) => s.origin)
  const notReady = useRunStore((s) => s.notReady)
  const starting = useRunStore((s) => s.isStarting)
  const startingFrom = useRunStore((s) => s.startingFrom)
  const preparing = useMobileStore((s) => s.preparing !== null)
  const mobile = useProjectStore((s) => s.layout?.automation === 'appium')
  const collapsed = useRunStore((s) => s.resultsCollapsed)
  const hiddenRunStartedAt = useRunStore((s) => s.hiddenRunStartedAt)
  const resultsId = useId()
  const projectPath = useProjectStore((s) => s.projectPath)
  const [filter, setFilter] = useState<Filter>('all')
  const [now, setNow] = useState(() => Date.now())
  const [detailsOpen, setDetailsOpen] = useState(false)
  const { lines: stepLines, notAllowed } = useFailedStepLines(run, projectPath, mobile)
  const recordedTests = useRecordedTests()

  const active = run !== null && run.finished === null
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return (): void => clearInterval(timer)
  }, [active])

  // Known while the run is still getting there: a test that is done opened the app
  const opened =
    mobile && run !== null && Object.values(run.tests).some((x) => x.state === 'passed')
  const usedBefore = phoneUsedBefore(projectPath)
  useEffect(() => {
    if (opened) markPhoneUsed(run?.projectPath ?? null)
  }, [opened, run?.projectPath])

  // A mobile run that is being prepared, or didn't start, says so where it was started from.
  if (preparing && panelRoute(startingFrom) === routeKey) {
    return (
      <div key="preparing" ref={bringIntoView}>
        <MobilePreparing />
      </div>
    )
  }
  if (notReady && panelRoute(notReady.origin) === routeKey) {
    return (
      <div key="not-ready" ref={bringIntoView}>
        <MobileNotReady notReady={notReady} />
      </div>
    )
  }

  if (!run) return null

  if (projectPath && run.projectPath !== projectPath) {
    // Another project's result means nothing here
    if (!active) return null
    const project = run.projectPath.split(/[\\/]/).filter(Boolean).pop() ?? run.projectPath
    return (
      <div data-testid="run-panel" className="p-3 text-sm text-neutral-dk">
        {t('run.otherProject', { project })}
      </div>
    )
  }
  if (origin?.route !== routeKey) return null
  // Record hid this run; it stays hidden until a later run replaces it (V5)
  if (run.startedAt === hiddenRunStartedAt) return null

  if (run.finished?.status === 'needsPackages') return <RunPackagesMissing />

  const { finished } = run
  const { done, total } = progress(run)
  const indeterminate = !finished && (run.phase === null || run.phase === 'booting' || total === 0)
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
  const label = finished
    ? t(`run.result.${finished.status}`)
    : t(`run.phase.${run.phase ?? 'booting'}`)
  const end = finished ? Date.parse(finished.finishedAt) : now
  const elapsed = formatElapsed(end - Date.parse(run.startedAt))
  const tests = run.order.map((id) => run.tests[id]).filter((x) => matches(filter, x.state))
  const files = [...new Set(tests.map((x) => x.file))]
  // The steps tell whether what was printed could be a password
  const showing = (): { steps: Step[]; hidden: string } => ({
    steps: [...new Set(Object.values(run.tests).map(({ file }) => file))].flatMap((file) =>
      stepsForFile(recordedTests, file)
    ),
    hidden: t('run.hiddenValue')
  })
  const reason = finished?.status === 'errored' ? errorReason(run, showing()) : null
  const hasFailures =
    Object.values(run.tests).some((x) => x.state === 'failed') || (finished?.counts.failed ?? 0) > 0
  // What an empty list means depends on where the run is: a verdict only once it is over,
  // and a run the old reporter counted as failed without listing its tests says so
  const emptyLine = (): string => {
    if (filter === 'failed') {
      if (hasFailures) return 'failedUnlisted'
      return finished ? 'failed' : 'failedSoFar'
    }
    if (filter === 'all') return finished ? 'noneListed' : 'all'
    return filter
  }

  const row = (test: RunTestView): React.ReactElement => {
    const stepLine = stepLines.get(test.id)
    const recorded = stepLine ? recordedTestForFile(recordedTests, test.file) : undefined
    return (
      <li
        key={test.id}
        data-testid="run-test-row"
        className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 px-3 text-sm"
      >
        <span
          className={`text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${stateClass[test.state]}`}
        >
          {t(`run.state.${test.state}`)}
        </span>
        <span className="flex-1 min-w-[6rem] truncate text-neutral-dark">{test.description}</span>
        {run.workers > 1 && test.worker !== undefined && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-lt text-neutral-dk">
            {`w${test.worker}`}
          </span>
        )}
        {test.attempt !== undefined && test.attempt > 1 && (
          <span className="text-xs text-neutral-md">{`#${test.attempt}`}</span>
        )}
        {test.durationMs !== undefined && (
          <span className="text-xs text-neutral-md whitespace-nowrap">
            {formatDuration(test.durationMs)}
          </span>
        )}
        {stepLine && (
          <span
            data-testid="run-failed-step-line"
            className="max-w-[60%] break-words text-xs text-neutral-dk"
          >
            {stepLine}
          </span>
        )}
        {recorded && (
          <Tooltip content={t('tooltips.failedStep.fixInTest')} position="top">
            <Link
              to={fixInTestRoute(recorded.id)}
              className="text-xs text-ruby hover:underline whitespace-nowrap"
            >
              {t('failedStep.fixInTest')}
            </Link>
          </Tooltip>
        )}
      </li>
    )
  }

  return (
    <div
      data-testid="run-panel"
      className="flex flex-col border border-neutral-bdr rounded-md bg-white"
    >
      <div
        className={`flex flex-wrap items-center gap-3 p-3 ${collapsed ? '' : 'border-b border-neutral-bdr'}`}
      >
        <span data-testid="run-phase" className="font-medium text-neutral-dark">
          {label}
        </span>
        <div data-testid="run-progress" className="flex items-center gap-2 flex-1 min-w-[7rem]">
          <div className="relative h-1.5 flex-1 rounded-full bg-neutral-lt overflow-hidden">
            {indeterminate ? (
              <div data-indeterminate className="absolute inset-y-0 w-1/3 bg-ruby animate-pulse" />
            ) : (
              <div className="h-full bg-ruby" style={{ width: `${percent}%` }} />
            )}
          </div>
          {!indeterminate && (
            <span className="text-xs text-neutral-dk whitespace-nowrap">
              {t('run.progress', { done, total })}
            </span>
          )}
        </div>
        <span className="text-xs text-neutral-md">{elapsed}</span>
        {!finished && (
          <Tooltip content={t('tooltips.runPanel.cancel')} position="bottom">
            <button
              data-testid="run-cancel"
              className={buttonClass}
              onClick={() => void useRunStore.getState().cancel()}
            >
              {t('run.cancel')}
            </button>
          </Tooltip>
        )}
        {finished && onRunAgain && (
          <Tooltip content={t('tooltips.runPanel.runAgain')} position="bottom">
            <button
              data-testid="run-again"
              className={buttonClass}
              disabled={starting}
              onClick={onRunAgain}
            >
              {t('run.runAgain')}
            </button>
          </Tooltip>
        )}
        {finished && onRerunFailed && hasFailures && (
          <Tooltip content={t('tooltips.runPanel.rerunFailed')} position="bottom">
            <button
              data-testid="run-rerun-failed"
              className={buttonClass}
              title={t('run.rerunSerial')}
              disabled={starting}
              onClick={onRerunFailed}
            >
              {t('run.rerunFailed')}
            </button>
          </Tooltip>
        )}
        <Tooltip
          content={t(collapsed ? 'tooltips.runPanel.showResults' : 'tooltips.runPanel.minimise')}
          position="bottom"
        >
          <button
            data-testid="run-collapse"
            aria-label={t(collapsed ? 'run.showResults' : 'run.minimiseResults')}
            aria-expanded={!collapsed}
            aria-controls={resultsId}
            className="p-1 rounded text-neutral-dk hover:bg-neutral-50 transition-colors"
            onClick={() => useRunStore.getState().setResultsCollapsed(!collapsed)}
          >
            <Icon
              name="chevron-down"
              size={16}
              color="currentColor"
              className={`inline-flex transition-transform ${collapsed ? '-rotate-90' : ''}`}
            />
          </button>
        </Tooltip>
        {/* A finished run can be closed; a running one is stopped with Cancel first */}
        {finished && (
          <Tooltip content={t('tooltips.runPanel.close')} position="bottom">
            <button
              data-testid="run-close"
              aria-label={t('run.close')}
              className="p-1 rounded text-neutral-dk hover:bg-neutral-50 transition-colors"
              onClick={() => useRunStore.getState().hideCurrentRun()}
            >
              <Icon name="x" size={16} color="currentColor" className="inline-flex" />
            </button>
          </Tooltip>
        )}
      </div>

      {/* After a yes to installing them, so mostly on a project's first run */}
      {!finished && run.phase === 'installing' && (
        <p className="px-3 py-2 text-xs text-neutral-dk">{t('run.installingHint')}</p>
      )}

      {finished?.status === 'cancelled' && run.phase === 'installing' && (
        <p className="px-3 py-2 text-xs text-neutral-dk">{t('run.installStopped')}</p>
      )}

      {/* Until the first test is done: the first session on a phone builds and installs things */}
      {mobile && !finished && done === 0 && run.phase !== 'installing' && (
        <p className="px-3 py-2 text-xs text-neutral-dk">
          {t(usedBefore ? 'mobileRun.opening' : 'mobileRun.firstTime')}
        </p>
      )}

      {/* Why a run could not run stays in view even when minimised */}
      {reason && (
        <p data-testid="run-error-reason" className="px-3 py-2 text-xs text-neutral-dk break-words">
          {reason}
        </p>
      )}

      {notAllowed && (
        <p data-testid="run-results-not-allowed" className="px-3 py-2 text-xs text-neutral-dk">
          {t('testResults.notAllowed')}
        </p>
      )}

      {!collapsed && (
        <div id={resultsId}>
          {!run.liveEvents && (
            <p className="px-3 py-2 text-xs text-neutral-dk bg-neutral-lt">
              {t('run.updateReporter')}
            </p>
          )}

          <div data-testid="run-filter" className="flex flex-wrap gap-1 p-3 pb-0">
            {FILTERS.map((f) => (
              <Tooltip
                key={f}
                content={t(`tooltips.runPanel.filter${f[0].toUpperCase()}${f.slice(1)}`)}
                position="bottom"
              >
                <button
                  aria-pressed={filter === f}
                  className={`${buttonClass} ${filter === f ? 'bg-ruby-sub border-ruby' : ''}`}
                  onClick={() => setFilter(f)}
                >
                  {t(`run.filter.${f}`)}
                </button>
              </Tooltip>
            ))}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {tests.length === 0 && (
              <p data-testid="run-filter-empty" className="px-3 py-3 text-xs text-neutral-md">
                {t(`run.filterEmpty.${emptyLine()}`)}
              </p>
            )}
            {files.map((file) => (
              <div key={file}>
                <div className="px-3 pt-3 text-xs font-medium text-neutral-md truncate">{file}</div>
                <ul className="divide-y divide-neutral-bdr">
                  {tests.filter((x) => x.file === file).map(row)}
                </ul>
              </div>
            ))}
          </div>

          <details
            data-testid="run-tech-details"
            className="border-t border-neutral-bdr p-3"
            open={detailsOpen}
            onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
          >
            <summary className="text-xs text-neutral-dk cursor-pointer">
              {t('run.technicalDetails')}
            </summary>
            {(finished?.truncated || run.outputTrimmed) && (
              <p className="text-xs text-neutral-md mt-2">{t('run.trimmed')}</p>
            )}
            {/* Joining megabytes of output on every event is costly, so only while it's on show */}
            {detailsOpen && (
              <pre className="mt-2 p-2 rounded bg-black text-white text-xs overflow-auto whitespace-pre-wrap">
                {runOutput(run, showing())}
              </pre>
            )}
          </details>
        </div>
      )}
    </div>
  )
}

export default RunPanel
