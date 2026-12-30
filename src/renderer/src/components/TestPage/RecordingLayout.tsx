import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import StyledPanel from '@components/StyledPanel'
import { RECORDER_PARTITION } from '@shared/recorderSession'
import RecordingGuide from '@components/RecordingGuide'
import PhoneRecorder from '@components/PhoneRecorder'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { hasSeenGuide } from '@foundation/recordingGuideSeen'
import type { TestRecording } from '../../hooks/useTestRecording'

interface RecordingLayoutProps {
  /** The steps, on the left */
  steps: React.ReactNode
  recording: Pick<
    TestRecording,
    'recordingUrl' | 'preloadPath' | 'cancelReplay' | 'recordAgain' | 'isRecordingAgain'
  >
  /** Stop & save */
  onStop: () => void
  isReplaying: boolean
  /** Gives the embedded website the keyboard, e.g. so Esc reaches it while picking */
  focusBrowser?: boolean
}

/** While recording: the steps on the left, the website or phone being recorded on the right. */
const RecordingLayout: React.FC<RecordingLayoutProps> = ({
  steps,
  recording,
  onStop,
  isReplaying,
  focusBrowser = false
}) => {
  const { t } = useTranslation()
  const mobile = useProjectStore((state) => state.layout?.automation === 'appium')
  const phoneShown = useMobileStore((state) => state.screen !== null)
  const guideOpen = useRecorderStore((state) => state.guideOpen)
  const isPicking = useRecorderStore((state) => state.recordingTarget?.kind === 'pick')
  const isReplayingToBreakpoint = useRecorderStore((state) => state.isReplayingToBreakpoint)
  const [seen, setSeen] = useState(hasSeenGuide)
  // Only for a real recording, not while re-picking an element or replaying to a breakpoint
  const showGuide = (!seen || guideOpen) && !isPicking && !isReplayingToBreakpoint
  const cancel = (): void => (recording.isRecordingAgain ? onStop() : void recording.cancelReplay())
  return (
    <div className="flex-1 flex flex-row gap-4 min-h-[24rem]">
      <div className="w-[40%] min-h-0 flex flex-col">
        {showGuide && (
          <div className="mb-3 shrink-0">
            <RecordingGuide variant="card" onClose={() => setSeen(true)} />
          </div>
        )}
        <div data-testid="recording-steps" className="flex-1 min-h-0">
          <StyledPanel>{steps ?? <></>}</StyledPanel>
        </div>
      </div>
      <div className="w-[60%] border border-neutral-bdr rounded-lg overflow-hidden bg-white relative">
        {mobile ? (
          <PhoneRecorder
            onCancel={cancel}
            onStop={onStop}
            onRecordAgain={() => void recording.recordAgain()}
          />
        ) : (
          <RecordingBrowser
            url={recording.recordingUrl}
            preloadPath={recording.preloadPath}
            focus={focusBrowser}
          />
        )}
        {/* Until a phone's screen is there, it says how far getting it ready is */}
        {isReplaying && (!mobile || phoneShown) && (
          <div className="absolute inset-0 bg-amber-50/60 flex flex-col items-center justify-center gap-3 z-10">
            <p className="text-sm font-medium text-amber-700">
              {t(mobile ? 'phoneRecorder.replaying' : 'recorder.mainRecorderPanel.replaying')}
            </p>
            <button
              onClick={cancel}
              className="px-4 py-1.5 text-sm rounded border border-amber-400 bg-white text-amber-700 hover:bg-amber-50 font-medium"
            >
              {t('recorder.breakpoint.stopReplay')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// Chromium's word for a page that another one replaced before it was there
const ABORTED = -3

/** Without the path, which can hold what nobody should read over a shoulder */
const siteOf = (address: string): string => {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}

/** The embedded website being recorded; registers itself with main once loaded. */
const RecordingBrowser: React.FC<{
  url: string | null
  preloadPath: string | null
  focus: boolean
}> = ({ url, preloadPath, focus }) => {
  const { t } = useTranslation()
  const webviewRef = useRef<Electron.WebviewTag | null>(null)
  // The address that couldn't be opened, until another one was
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (focus) webviewRef.current?.focus()
  }, [focus])
  if (!url || !preloadPath) return null
  const tryAgain = (): void => {
    if (!failed) return
    setFailed(null)
    // Failing again is said by its event
    webviewRef.current?.loadURL(failed).catch(() => {})
  }
  return (
    <>
      <webview
        ref={(el: HTMLElement | null) => {
          const wv = el as unknown as Electron.WebviewTag | null
          if (wv && wv !== webviewRef.current) {
            webviewRef.current = wv
            wv.addEventListener('dom-ready', () => {
              window.api.registerRecorderWebContents(wv.getWebContentsId())
            })
            wv.addEventListener('did-fail-load', (e) => {
              if (e.isMainFrame && e.errorCode !== ABORTED) setFailed(e.validatedURL)
            })
            wv.addEventListener('did-navigate', () => setFailed(null))
          }
        }}
        src={url}
        partition={RECORDER_PARTITION}
        preload={`file://${preloadPath}`}
        style={{ width: '100%', height: '100%' }}
      />
      {failed !== null && (
        <div
          role="alert"
          className="absolute inset-0 bg-white flex flex-col items-center justify-center gap-3 p-6 text-sm text-neutral-dark"
        >
          <p className="max-w-md text-center break-words">
            {t('recorder.notOpened.message', { site: siteOf(failed) })}
          </p>
          <button
            type="button"
            onClick={tryAgain}
            className="px-4 py-1.5 rounded border border-neutral-bdr bg-white hover:bg-neutral-50 font-medium"
          >
            {t('recorder.notOpened.tryAgain')}
          </button>
        </div>
      )}
    </>
  )
}

export default RecordingLayout
