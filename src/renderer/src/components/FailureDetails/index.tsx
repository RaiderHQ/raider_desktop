import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { MessageContent } from '@components/TestResultCard/MessageContent'
import { foldFrames, parseFrame } from '@foundation/stackFrames'
import { resolveEditorTarget, type EditorTarget } from '@foundation/openInEditor'
import { imageDataUrl } from '@foundation/imageDataUrl'
import type { ShownFailure } from '../../hooks/useFailedStep'

interface FailureDetailsProps {
  failure: ShownFailure
  screenshot?: string
  /** Why there is no picture */
  otherAppOpen?: boolean
  durationMs?: number
  browser?: string
  projectPath?: string
  onOpenScreenshot?: () => void
  /** Folds everything but the screenshot into a closed Technical details section */
  collapsed?: boolean
}

const FoldedFrames: React.FC<{ lines: string[] }> = ({ lines }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <div data-testid="stack-frames-folded">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="text-neutral-md hover:underline"
      >
        {t('testResults.moreFrames', { count: lines.length })}
      </button>
      {open &&
        lines.map((line, i) => (
          <div key={i} className="text-neutral-md">
            {line}
          </div>
        ))}
    </div>
  )
}

const FailureDetails: React.FC<FailureDetailsProps> = ({
  failure,
  screenshot,
  otherAppOpen,
  durationMs,
  browser,
  projectPath,
  onOpenScreenshot,
  collapsed = false
}) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [target, setTarget] = useState<EditorTarget | null>(null)
  const [traceOpen, setTraceOpen] = useState(false)
  const [thumb, setThumb] = useState('')
  const { appFrame, backtrace } = failure

  useEffect(() => {
    let active = true
    setTarget(null)
    if (appFrame && projectPath) {
      resolveEditorTarget(projectPath, appFrame, window.api).then((resolved) => {
        if (active) setTarget(resolved)
      })
    }
    return (): void => {
      active = false
    }
  }, [appFrame, projectPath])

  useEffect(() => {
    let active = true
    setThumb('')
    if (screenshot) {
      window.api
        .readImage(screenshot)
        .then((res: { success: boolean; data?: string; fileExt?: string }) => {
          const url = res.success ? imageDataUrl(res) : null
          if (active && url) setThumb(url)
        })
        .catch(() => {})
    }
    return (): void => {
      active = false
    }
  }, [screenshot])

  const frame = appFrame ? parseFrame(appFrame) : null
  const locationLabel = frame ? `${frame.file}:${frame.line}` : appFrame
  const segments = foldFrames(backtrace, appFrame)

  const openInEditor = (e: React.MouseEvent): void => {
    e.stopPropagation()
    if (!target) return
    navigate('/file-editor', {
      state: { fileName: target.fileName, filePath: target.filePath, line: target.line }
    })
  }

  const technical = (
    <>
      {failure.exceptionClass && (
        <p className="text-xs font-semibold text-red-600 break-all">{failure.exceptionClass}</p>
      )}
      <MessageContent message={failure.message ?? t('failedStep.messageHidden')} />
      {appFrame && (
        <p data-testid="failure-location-row" className="mt-2 text-xs text-neutral-md">
          {t('testResults.failedAt')}{' '}
          {target ? (
            <button
              type="button"
              data-testid="failure-location"
              title={appFrame}
              onClick={openInEditor}
              className="text-ruby hover:underline"
            >
              {locationLabel}
            </button>
          ) : (
            <span data-testid="failure-location" title={appFrame}>
              {locationLabel}
            </span>
          )}
          {durationMs !== undefined && <span> · {durationMs} ms</span>}
          {browser && <span> · {browser}</span>}
        </p>
      )}
      {!appFrame && (durationMs !== undefined || browser) && (
        <p className="mt-2 text-xs text-neutral-md">
          {[durationMs !== undefined ? `${durationMs} ms` : null, browser]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {backtrace.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            data-testid="stack-trace-toggle"
            aria-expanded={traceOpen}
            onClick={(e) => {
              e.stopPropagation()
              setTraceOpen(!traceOpen)
            }}
            className="text-xs text-ruby hover:underline"
          >
            {t('testResults.stackTrace')}
          </button>
          {traceOpen && (
            <div className="mt-1 text-xs font-mono bg-neutral-50 border border-neutral-bdr rounded px-3 py-2 overflow-auto max-h-60 break-all">
              {segments.map((segment, i) =>
                segment.kind === 'project' ? (
                  <div
                    key={i}
                    data-testid="stack-frame-project"
                    className="bg-yellow-100 font-semibold"
                  >
                    {segment.text}
                  </div>
                ) : (
                  <FoldedFrames key={i} lines={segment.lines} />
                )
              )}
            </div>
          )}
        </div>
      )}
    </>
  )

  return (
    <div data-testid="failure-details" className="mt-2 flex gap-4 items-start">
      {screenshot && (
        <div className="w-[45%] shrink-0 aspect-video">
          {thumb ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenScreenshot?.()
              }}
              className="block w-full h-full"
              aria-label={t('testResults.viewScreenshot')}
            >
              <img
                src={thumb}
                alt={t('testResults.screenshotAlt')}
                className="w-full h-full object-contain rounded border border-neutral-bdr"
              />
            </button>
          ) : (
            <div className="w-full h-full flex items-center justify-center rounded border border-neutral-bdr bg-neutral-50">
              <button
                type="button"
                data-testid="screenshot-fallback"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenScreenshot?.()
                }}
                className="text-xs text-ruby hover:underline"
              >
                {t('testResults.viewScreenshot')}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="min-w-0 flex-1">
        {otherAppOpen && (
          <p className="mb-1 text-xs text-neutral-dark">{t('failedStep.otherAppOpen')}</p>
        )}
        {collapsed ? (
          <details data-testid="technical-details">
            <summary className="text-xs text-neutral-md cursor-pointer hover:text-neutral-dark">
              {t('failedStep.technicalDetails')}
            </summary>
            <div className="mt-1">{technical}</div>
          </details>
        ) : (
          technical
        )}
      </div>
    </div>
  )
}

export default FailureDetails
