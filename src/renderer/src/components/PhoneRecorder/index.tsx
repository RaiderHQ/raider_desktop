import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import MobilePreparing from '@components/MobilePreparing'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useProjectStore from '@foundation/Stores/projectStore'
import { markPhoneUsed, phoneUsedBefore } from '@foundation/phoneUsedBefore'
import {
  elementAt,
  type ChosenField,
  type MobileAction,
  type MobileHint,
  type MobileScreen,
  type Rect
} from '@shared/types/mobileScreen'
import ClosedMessages from './ClosedMessages'
import TypingBar from './TypingBar'
import { useWheelFromOutside } from './useWheelFromOutside'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

// Less than this, in the window's pixels, is a click with an unsteady hand
const DRAG_PX = 10
// One turn of a wheel or trackpad is many events: one swipe once they stop
const WHEEL_PAUSE_MS = 150
const WHEEL_MIN_PX = 20

const percent = (part: number, whole: number): string => `${(part / whole) * 100}%`

const outlineStyle = (rect: Rect, screen: MobileScreen): React.CSSProperties => ({
  left: percent(rect.x, screen.width),
  top: percent(rect.y, screen.height),
  width: percent(rect.width, screen.width),
  height: percent(rect.height, screen.height)
})

interface Point {
  x: number
  y: number
}

interface PhoneRecorderProps {
  /** Ends getting the phone ready */
  onCancel: () => void
  /** What there is to do once the phone was closed */
  onStop: () => void
  onRecordAgain: () => void
}

/**
 * The phone's screen as a picture. What the user does on it is done on the phone; the picture
 * then shows the result. While that takes, nothing can be done, so no tap lands on a screen the
 * user hasn't seen.
 */
const PhoneRecorder: React.FC<PhoneRecorderProps> = ({ onCancel, onStop, onRecordAgain }) => {
  const { t } = useTranslation()
  const screen = useMobileStore((s) => s.screen)
  const [working, setWorking] = useState(false)
  // The screen that the last action led to; the picture of it can still be on its way
  const [newest, setNewest] = useState(0)
  const busy = working || (screen?.revision ?? 0) < newest
  const [hint, setHint] = useState<MobileHint | null>(null)
  const [field, setField] = useState<ChosenField | null>(null)
  const [pointer, setPointer] = useState<Point | null>(null)
  const pressed = useRef<Point | null>(null)
  const picture = useRef<HTMLDivElement>(null)
  const wheelFromOutside = useWheelFromOutside(picture)
  const wheel = useRef<{ timer: number; at: Point; x: number; y: number } | null>(null)
  const isRecording = useRecorderStore((s) => s.isRecording)
  const isReplaying = useRecorderStore((s) => s.isReplayingToBreakpoint)
  const assertPicking = useRecorderStore((s) => s.assertPicking)
  // Picking a new element for a step that checks something looks for words too
  const picksCheck = useRecorderStore((s) => {
    const stepId = s.recordingTarget?.kind === 'pick' ? s.recordingTarget.stepId : null
    const step = s.activeTest?.steps.find(({ id }) => id === stepId)
    return step?.kind === 'assert' || step?.kind === 'wait'
  })
  const purpose = assertPicking || picksCheck ? 'check' : 'tap'
  const isPicking = useRecorderStore((s) => s.assertPicking || s.recordingTarget?.kind === 'pick')

  const projectPath = useProjectStore((s) => s.projectPath)
  const opened = screen !== null
  useEffect(() => {
    if (opened) markPhoneUsed(projectPath)
  }, [opened, projectPath])

  // Another recording starts afresh
  useEffect(() => {
    if (!opened) return
    setHint(null)
    setNewest(0)
  }, [opened])

  // A new screen has no chosen field, and what was said about the last one is over
  useEffect(() => setField(null), [screen?.revision, purpose])
  useEffect(
    () => (): void => {
      if (wheel.current) window.clearTimeout(wheel.current.timer)
    },
    []
  )

  if (!screen && isRecording && !isReplaying) {
    return (
      <div role="alert" className="p-6 space-y-3 text-sm text-neutral-dark">
        <p>{t('phoneRecorder.ended')}</p>
        <p>{t('phoneRecorder.endedNext')}</p>
        <div className="flex gap-2">
          <button type="button" className={buttonClass} onClick={onStop}>
            {t('testPage.stop')}
          </button>
          <button type="button" className={buttonClass} onClick={onRecordAgain}>
            {t('phoneRecorder.recordAgain')}
          </button>
        </div>
      </div>
    )
  }
  if (!screen) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 gap-3">
        <MobilePreparing onCancel={onCancel} />
        {!phoneUsedBefore(projectPath) && (
          <p className="text-xs text-neutral-md">{t('mobileRun.firstTime')}</p>
        )}
      </div>
    )
  }

  const act = async (action: MobileAction): Promise<void> => {
    if (busy) return
    setWorking(true)
    setHint(null)
    try {
      const result = await window.api.actOnPhone(screen.revision, action)
      setHint(result.hint ?? null)
      setNewest(result.revision ?? 0)
      if (action.kind === 'tap') setField(result.field ?? null)
    } catch (error) {
      console.error('The phone did not take the action:', error)
      setHint('failed')
    } finally {
      setWorking(false)
    }
  }

  /** Where the pointer is, in the screen's own units */
  const pointOf = (e: { currentTarget: Element; clientX: number; clientY: number }): Point => {
    const box = e.currentTarget.getBoundingClientRect()
    return {
      x: ((e.clientX - box.left) / box.width) * screen.width,
      y: ((e.clientY - box.top) / box.height) * screen.height
    }
  }

  const swipe = (from: Point, to: Point): void => {
    // A swipe has no meaning while an element is being picked
    if (purpose === 'check') return
    void act({ kind: 'swipe', fromX: from.x, fromY: from.y, toX: to.x, toY: to.y })
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    const from = pressed.current
    pressed.current = null
    if (!from || e.button !== 0) return
    const to = pointOf(e)
    const scale = e.currentTarget.getBoundingClientRect().width / screen.width
    const moved = Math.hypot(to.x - from.x, to.y - from.y) * scale
    if (moved >= DRAG_PX) swipe(from, to)
    else void act({ kind: 'tap', x: from.x, y: from.y })
  }

  const onWheel = (e: React.WheelEvent): void => {
    if (busy || wheelFromOutside.current) return
    const { x, y, at, timer } = wheel.current ?? { x: 0, y: 0, at: pointOf(e), timer: 0 }
    window.clearTimeout(timer)
    const turned = { x: x + e.deltaX, y: y + e.deltaY }
    wheel.current = {
      ...turned,
      at,
      timer: window.setTimeout(() => {
        wheel.current = null
        if (Math.max(Math.abs(turned.x), Math.abs(turned.y)) < WHEEL_MIN_PX) return
        // The page follows the finger, so down the page is a finger going up
        swipe(at, { x: at.x - turned.x, y: at.y - turned.y })
      }, WHEEL_PAUSE_MS)
    }
  }

  const hovered =
    pointer && !busy ? elementAt(screen.elements, pointer.x, pointer.y, purpose) : null

  return (
    <div
      data-testid="phone-recorder"
      className="h-full flex flex-col min-[700px]:flex-row gap-3 p-3"
    >
      {/* Beside the picture, so that it keeps its size when there is a field to type into. In a
          narrow window that would leave the picture no room */}
      <div className="min-[700px]:w-44 shrink-0 flex flex-col gap-2">
        <div className="flex gap-2">
          {screen.os === 'android' && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy || purpose === 'check'}
              onClick={() => void act({ kind: 'back' })}
            >
              {t('phoneRecorder.back')}
            </button>
          )}
          <button
            type="button"
            className={buttonClass}
            disabled={busy}
            onClick={() => void act({ kind: 'refresh' })}
          >
            {t('phoneRecorder.refresh')}
          </button>
        </div>
        <p role="status" className="text-xs text-neutral-dk">
          {busy
            ? t('phoneRecorder.busy')
            : t(`phoneRecorder.hint.${hint ?? (isPicking ? 'pick' : 'none')}`)}
        </p>
        {field && <TypingBar field={field} busy={busy} onAction={(action) => void act(action)} />}
        {screen.os === 'ios' && projectPath && (
          <ClosedMessages projectPath={projectPath} buttonClass={buttonClass} />
        )}
      </div>
      <div
        className="flex-1 min-w-0 min-h-0 flex justify-center items-start"
        style={{ containerType: 'size' }}
      >
        <div
          ref={picture}
          data-testid="phone-screen"
          aria-busy={busy}
          className={`relative select-none touch-none ${busy ? 'cursor-progress' : 'cursor-pointer'}`}
          // As large as fits both ways: a phone on its side is as wide as there is room
          style={{
            aspectRatio: `${screen.width} / ${screen.height}`,
            width: `min(100cqw, ${(screen.width / screen.height) * 100}cqh)`
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || busy) return
            pressed.current = pointOf(e)
            e.currentTarget.setPointerCapture?.(e.pointerId)
          }}
          onPointerMove={(e) => setPointer(pointOf(e))}
          onPointerLeave={() => setPointer(null)}
          onPointerCancel={() => (pressed.current = null)}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
        >
          <img
            src={screen.image}
            alt={t('phoneRecorder.picture')}
            draggable={false}
            className={`w-full h-full border border-neutral-bdr rounded-lg ${busy ? 'opacity-60' : ''}`}
          />
          {hovered && (
            <div
              data-testid="phone-outline"
              aria-hidden
              className="absolute border-2 border-ruby rounded-sm pointer-events-none"
              style={outlineStyle(hovered.rect, screen)}
            />
          )}
        </div>
      </div>
    </div>
  )
}

export default PhoneRecorder
