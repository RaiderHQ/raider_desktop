import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import MobilePreparing from '@components/MobilePreparing'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useProjectStore from '@foundation/Stores/projectStore'
import { markPhoneUsed, phoneUsedBefore } from '@foundation/phoneUsedBefore'
import {
  contains,
  elementAt,
  type ChosenField,
  type MobileAction,
  type MobileHint,
  type MobileScreen,
  type Rect
} from '@shared/types/mobileScreen'
import SegmentedControl from '@components/SegmentedControl'
import { cancelAssertPick } from '@components/TestPage/AssertPick'
import { isContentCheck } from '@shared/fieldSecrecy'
import Icon from '@components/Icon'
import type { InspectWhich } from '@shared/types/inspect'
import { buttonClass } from './buttonClass'
import ClosedMessages, { useMessagesNote } from './ClosedMessages'
import ElementSearch from './ElementSearch'
import InspectAdvanced from './InspectAdvanced'
import InspectPanel from './InspectPanel'
import TypingBar from './TypingBar'
import { MAX_OUTLINED, useElementSearch } from './useElementSearch'
import { useInspector } from './useInspector'
import { useKeptFocus } from './useKeptFocus'
import { useMessageRoom } from './useMessageRoom'
import { useWheelFromOutside } from './useWheelFromOutside'
import { useWindowAtLeast } from './useWindowWidth'

// Less than this, in the window's pixels, is a click with an unsteady hand
const DRAG_PX = 10
// One turn of a wheel or trackpad is many events: one swipe once they stop
const WHEEL_PAUSE_MS = 150
const WHEEL_MIN_PX = 20
// Below this there is no room for the wide column of Inspect beside the picture
const BESIDE_PX = 1150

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
  // The screen that a tap on what was selected led to
  const [tappedTo, setTappedTo] = useState(0)
  const [field, setField] = useState<ChosenField | null>(null)
  const [pointer, setPointer] = useState<Point | null>(null)
  const pressed = useRef<Point | null>(null)
  const picture = useRef<HTMLDivElement>(null)
  const wheel = useRef<{ timer: number; at: Point; x: number; y: number } | null>(null)
  const isRecording = useRecorderStore((s) => s.isRecording)
  const isReplaying = useRecorderStore((s) => s.isReplayingToBreakpoint)
  const assertPicking = useRecorderStore((s) => s.assertPicking)
  // Picking a new element for a step that checks something looks for words too
  const forStep = useRecorderStore((s) => {
    const stepId = s.recordingTarget?.kind === 'pick' ? s.recordingTarget.stepId : null
    return s.activeTest?.steps.find(({ id }) => id === stepId)
  })
  const picksCheck = forStep?.kind === 'assert' || forStep?.kind === 'wait'
  const purpose = assertPicking || picksCheck ? 'check' : 'tap'
  const isPicking = useRecorderStore((s) => s.assertPicking || s.recordingTarget?.kind === 'pick')

  const [inspecting, setInspecting] = useState(false)
  const wheelFromOutside = useWheelFromOutside(picture, inspecting)
  const inspector = useInspector(screen, inspecting, busy)
  const search = useElementSearch(screen, inspecting)
  const { selected, clear: clearSelection } = inspector
  const { area, message } = useMessageRoom()
  const below = useRef<HTMLDivElement>(null)
  const hasRoomBeside = useWindowAtLeast(BESIDE_PX)
  const whole = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  useKeptFocus(whole, panel, !busy && !inspector.looking)
  const pickingStep = useRecorderStore((s) => s.pickingStep)
  // Where the last click selected something: another one there goes further inside
  const clicked = useRef<Point | null>(null)

  const projectPath = useProjectStore((s) => s.projectPath)
  const opened = screen !== null
  const messages = useMessagesNote(screen?.os === 'ios' ? projectPath : null)
  useEffect(() => {
    if (opened) markPhoneUsed(projectPath)
  }, [opened, projectPath])

  // Another recording starts afresh
  useEffect(() => {
    setInspecting(false)
    if (!opened) return
    setHint(null)
    setNewest(0)
    setTappedTo(0)
  }, [opened])

  // A new screen has no chosen field, and what was said about the last one is over
  useEffect(() => setField(null), [screen?.revision, purpose, inspecting, selected])
  useEffect(() => {
    clicked.current = null
  }, [screen?.revision])
  // Main forgets the selection when picking begins or ends: what is done with it now is another
  useEffect(() => clearSelection(), [pickingStep, assertPicking, clearSelection])
  // The next click on the picture is for the check
  useEffect(() => {
    if (assertPicking) setInspecting(false)
  }, [assertPicking])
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

  const copy = (text: string, said: string): void => {
    navigator.clipboard.writeText(text).then(
      () => toast.success(said),
      () => toast.error(t('phoneRecorder.inspect.copyFailed'))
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
      const isTapped = action.kind === 'use' && action.purpose === 'tap' && !result.hint
      setTappedTo((isTapped && result.revision) || 0)
      if (action.kind === 'tap' || action.kind === 'use') setField(result.field ?? null)
      if (result.ruby) copy(result.ruby, t('phoneRecorder.inspect.copied'))
    } catch (error) {
      console.error('The phone did not take the action:', error)
      setHint('failed')
    } finally {
      setWorking(false)
    }
  }

  /** The tree is further down in the panel, and who uses it stays there */
  const selectElement = (which: InspectWhich, isFromTree = false): void => {
    // The action that is going on is about the one that is selected now
    if (busy) return
    setHint(null)
    if (!isFromTree) showPanelStart()
    inspector.select(which)
  }

  /** Above the picture or in it nothing moves: only what was scrolled past the start of the panel */
  const showPanelStart = (): void => {
    const column = below.current
    if (!column) return
    column.scrollTop = 0
    const top = area.current?.getBoundingClientRect().top ?? 0
    if (column.getBoundingClientRect().top < top) column.scrollIntoView({ block: 'start' })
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
    const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y) * scale
    const moved = distance(from, to)
    if (inspecting) {
      if (moved >= DRAG_PX) return
      const isSameSpot = clicked.current !== null && distance(clicked.current, from) < DRAG_PX
      if (!isSameSpot) clicked.current = from
      selectElement({ ...from, ...(isSameSpot && selected && { after: selected.element }) })
      return
    }
    if (moved >= DRAG_PX) swipe(from, to)
    else void act({ kind: 'tap', x: from.x, y: from.y })
  }

  const onWheel = (e: React.WheelEvent): void => {
    if (busy || inspecting || wheelFromOutside.current) return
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

  // A click there selects no key, and only main knows what can be used behind them
  const isOnKeys =
    inspecting &&
    pointer !== null &&
    screen.elements.some(
      ({ keyboard, visible, rect }) => keyboard && visible && contains(rect, pointer.x, pointer.y)
    )
  const hovered =
    pointer && !busy && !isOnKeys
      ? elementAt(screen.elements, pointer.x, pointer.y, inspecting ? 'tap' : purpose)
      : null
  const outlined = selected && screen.elements[selected.element]
  // A phone on its side needs the width for its picture
  const isWide = screen.width > screen.height
  // What an action answered says more than what became of the selection
  const isTappedAway = inspector.hint === 'gone' && screen.revision === tappedTo
  const said =
    hint ??
    (inspecting
      ? ((isTappedAway ? 'tapped' : inspector.hint) ??
        (screen.elements.length === 0 ? 'unreadable' : null))
      : isPicking
        ? 'pick'
        : 'none')

  const isBeside = !isWide && hasRoomBeside
  const status = (
    <p
      ref={inspecting && !isBeside ? message : undefined}
      role="status"
      // Below the picture nobody would see it
      className={`text-xs text-neutral-dk empty:hidden ${
        inspecting && !isBeside ? 'sticky bottom-0 z-10 order-last bg-white border-t py-1' : ''
      }`}
    >
      {busy ? t('phoneRecorder.busy') : said && t(`phoneRecorder.hint.${said}`)}
    </p>
  )
  const searchBar = inspecting && (
    <ElementSearch
      search={search}
      selected={selected?.element}
      busy={busy}
      onSelect={(element) => selectElement({ element })}
    />
  )
  const ratio = screen.width / screen.height

  return (
    <div ref={whole} data-testid="phone-recorder" className="h-full flex flex-col gap-3 p-3">
      <div className="shrink-0 flex flex-wrap items-center gap-2">
        <SegmentedControl
          compact
          testId="phone-mode"
          label={t('phoneRecorder.inspect.mode')}
          tooltip={t('phoneRecorder.inspect.modeTooltip')}
          options={[
            { value: 'use', label: t('phoneRecorder.inspect.useApp') },
            { value: 'inspect', label: t('phoneRecorder.inspect.on') }
          ]}
          value={inspecting ? 'inspect' : 'use'}
          onChange={(mode) => {
            if (mode === 'inspect' && assertPicking) cancelAssertPick()
            // A turn of the wheel right before would still become a swipe
            if (wheel.current) window.clearTimeout(wheel.current.timer)
            wheel.current = null
            clicked.current = null
            setHint(null)
            setInspecting(mode === 'inspect')
          }}
        />
        {screen.os === 'android' && (
          <button
            type="button"
            className={buttonClass}
            disabled={busy || inspecting || purpose === 'check'}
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
        {isBeside && searchBar}
      </div>
      {/* What Inspect shows would push it out of view */}
      {inspecting && (
        <ClosedMessages
          note={messages}
          onDismiss={() => {
            messages.dismiss()
            panel.current?.focus({ preventScroll: true })
          }}
        />
      )}
      {/* Beside the picture, so that it keeps its size when there is a field to type into. In a
          narrow window that would leave the picture no room. What Inspect shows is wider: there it
          goes below the picture sooner, with all but the picture to scroll to */}
      <div
        ref={area}
        data-testid="phone-body"
        className={`flex-1 min-h-0 flex gap-3 ${
          !inspecting
            ? 'flex-col min-[700px]:flex-row'
            : isBeside
              ? 'flex-row'
              : 'flex-col overflow-y-auto'
        }`}
      >
        {inspecting && !isBeside && status}
        <div
          ref={below}
          data-testid="phone-column"
          className={`shrink-0 flex flex-col gap-2 ${
            !inspecting ? 'min-[700px]:w-44' : isBeside ? 'w-80 overflow-y-auto pr-1' : ''
          }`}
        >
          {(!inspecting || isBeside) && status}
          {!isBeside && searchBar}
          {inspecting ? (
            <InspectPanel
              screen={screen}
              inspector={inspector}
              busy={busy}
              forStep={!forStep ? null : isContentCheck(forStep) ? 'text' : 'any'}
              isPicking={pickingStep !== null}
              panel={panel}
              onSelect={(which) => selectElement(which)}
              onUse={(what) =>
                selected &&
                void act({
                  kind: 'use',
                  element: selected.element,
                  option: inspector.chosen,
                  purpose: what
                })
              }
            >
              {field && (
                <TypingBar field={field} busy={busy} onAction={(action) => void act(action)} />
              )}
            </InspectPanel>
          ) : (
            field && <TypingBar field={field} busy={busy} onAction={(action) => void act(action)} />
          )}
          {inspecting && (
            <InspectAdvanced
              screen={screen}
              selected={selected?.element}
              busy={busy}
              onSelect={(element) => selectElement({ element }, true)}
              onCopy={copy}
            />
          )}
          {!inspecting && <ClosedMessages note={messages} />}
        </div>
        <div
          className={`relative min-w-0 flex justify-center items-start ${
            !inspecting || isBeside ? 'flex-1 min-h-0' : 'order-first shrink-0 max-h-full'
          }`}
          style={{
            containerType: 'size',
            // As high as the picture at most, so that the rest starts right below it
            ...(inspecting && !isBeside && { aspectRatio: ratio })
          }}
        >
          {inspecting && !isBeside && selected && (
            // What was selected is out of view. As wide as the room beside the picture allows
            <button
              type="button"
              aria-hidden
              tabIndex={-1}
              title={t('phoneRecorder.inspect.showSelected')}
              onClick={() => below.current?.scrollIntoView({ block: 'start' })}
              style={{ width: `clamp(0px, 50cqw - ${ratio * 50}cqh - 8px, 28px)` }}
              className="absolute right-0 bottom-0 h-7 flex items-center justify-center rounded bg-blue-700 overflow-hidden"
            >
              <Icon name="chevron-down" size={16} color="white" />
            </button>
          )}
          <div
            ref={picture}
            data-testid="phone-screen"
            aria-busy={busy}
            className={`relative select-none touch-none ${
              busy ? 'cursor-progress' : inspecting ? 'cursor-crosshair' : 'cursor-pointer'
            }`}
            // As large as fits both ways: a phone on its side is as wide as there is room
            style={{
              aspectRatio: `${screen.width} / ${screen.height}`,
              width: `min(100cqw, ${ratio * 100}cqh)`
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
            {inspecting && (
              <div className="absolute inset-0 rounded-lg border-4 border-blue-700 overflow-hidden pointer-events-none">
                <p
                  data-testid="inspect-frame"
                  className="px-1 pb-0.5 bg-blue-700 text-white font-medium text-center whitespace-nowrap"
                  // On one line, however small the picture is: more would cover the app's own title
                  style={{
                    fontSize: `min(0.75rem, 4.5cqw, ${ratio * 4.5}cqh)`
                  }}
                >
                  {t('phoneRecorder.inspect.frame')}
                </p>
              </div>
            )}
            {inspecting &&
              search.onScreen
                .slice(0, MAX_OUTLINED)
                .map((element) => (
                  <div
                    key={element}
                    data-testid="search-outline"
                    aria-hidden
                    className="absolute border border-dashed border-blue-700 bg-blue-700/5 rounded-sm pointer-events-none"
                    style={outlineStyle(screen.elements[element].rect, screen)}
                  />
                ))}
            {inspecting && outlined?.visible && (
              <div
                data-testid="inspect-outline"
                aria-hidden
                className="absolute border-[3px] border-dashed border-blue-700 bg-blue-700/10 rounded-sm pointer-events-none"
                style={outlineStyle(outlined.rect, screen)}
              />
            )}
            {hovered && (
              <div
                data-testid="phone-outline"
                aria-hidden
                className={`absolute border-2 rounded-sm pointer-events-none ${
                  inspecting ? 'border-dashed border-blue-700' : 'border-ruby'
                }`}
                style={outlineStyle(hovered.rect, screen)}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default PhoneRecorder
