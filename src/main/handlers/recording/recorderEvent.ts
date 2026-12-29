import { randomUUID } from 'crypto'
import { join } from 'path'
import { writeFileSync } from 'fs'
import { webContents } from 'electron'
import { appState } from '../appState'
import { pageSecrets } from './pageSecrets'
import { signsOf } from '../../../shared/fieldSecrecy'
import { renderStep } from '../../codegen/steps'
import { isLocator, type ElementTarget, type Step } from '../../../shared/types/step'
import type { TraceStep } from '../../../shared/types/traceStep'
import { PICK_GRACE_MS } from '../../../shared/types/pick'

export interface RecorderEventData {
  action: 'click' | 'type' | 'sendKeys'
  selector: string
  strategy: string
  tagName: string
  value?: string
  /** A password field: the preload sends this flag and never the value */
  secret?: boolean
  pageUrl?: string
  innerText?: string
  ariaLabel?: string
  placeholder?: string
  locator?: unknown
  /** A click on a layout element with no words of its own (a region of the page) */
  region?: unknown
  boundingRect?: { x: number; y: number; width: number; height: number }
}

export interface LabelHints {
  innerText?: string
  ariaLabel?: string
  placeholder?: string
  /** Semantic locator from the preload; kept only when it is well-formed */
  locator?: unknown
  /** The preload's region flag; kept only when it is exactly true */
  region?: unknown
}

const LABEL_MAX = 60

// DOM key names the recorder keeps; anything else (letters, modifiers) is part of typing
const RECORDABLE_KEYS = new Set([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight'
])

const clean = (text: string | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()

/** Cuts on a word boundary with an ellipsis; inside a word only when there is no boundary to use. */
function shorten(text: string): string {
  if (text.length <= LABEL_MAX) return text
  const boundary = text.lastIndexOf(' ', LABEL_MAX - 1)
  const kept = boundary > LABEL_MAX / 2 ? text.slice(0, boundary) : text.slice(0, LABEL_MAX - 1)
  return `${kept.replace(/[\s,;:.\-–—]+$/, '')}…`
}

/** Human name for an element: its text (shortened), else aria-label, else placeholder. */
function elementLabel(hints: LabelHints): string | undefined {
  const label =
    shorten(clean(hints.innerText)) ||
    shorten(clean(hints.ariaLabel)) ||
    shorten(clean(hints.placeholder))
  return label || undefined
}

/** Builds an ElementTarget from the recorder's selector, or null when it has none usable. */
export function toElementTarget(
  strategy: string,
  selector: string,
  hints: LabelHints
): ElementTarget | null {
  if ((strategy !== 'id' && strategy !== 'css' && strategy !== 'xpath') || !selector) return null
  const label = elementLabel(hints)
  const target: ElementTarget = label
    ? { strategy, value: selector, label }
    : { strategy, value: selector }
  if (isLocator(hints.locator)) target.locator = hints.locator
  if (hints.region === true) target.region = true
  return target
}

/** Pure mapping from a recorder DOM event to a Step; null when the event isn't recordable. */
export function recorderEventToStep(data: RecorderEventData): Step | null {
  const element = toElementTarget(data.strategy, data.selector, data)
  if (!element) return null
  const id = randomUUID()
  switch (data.action) {
    case 'click':
      return { id, kind: 'click', element }
    case 'type':
      if (data.secret) return { id, kind: 'type', element, text: '', secret: true }
      // A SELECT change records its selected value; it gets its own step kind later
      return data.value === undefined ? null : { id, kind: 'type', element, text: data.value }
    case 'sendKeys':
      return data.value && RECORDABLE_KEYS.has(data.value)
        ? { id, kind: 'pressKey', element, key: data.value }
        : null
    default:
      return null
  }
}

/** A password field that shows its password looks like any other to a page opened since */
function withoutPassword(step: Step): Step {
  if (step.kind !== 'type') return step
  const known = pageSecrets()
  const signs = signsOf(step.element)
  if (!step.secret && !known.isField(signs)) {
    known.addPlain(step.text)
    return step
  }
  known.addField(signs)
  return { id: step.id, kind: 'type', element: step.element, text: '', secret: true }
}

function recorderEvent(data: RecorderEventData): void {
  // Ignore events triggered by the webview replay — only record real user actions
  if (appState.isReplayingInWebview) return
  // Picking an element records nothing; Esc there is a cancel, not a key step. A double-click's
  // second click lands just after the pick and isn't a step either
  if (appState.pickMode || Date.now() - appState.pickModeEndedAt < PICK_GRACE_MS) return

  const recorded = recorderEventToStep(data)
  if (!recorded) return
  const step = withoutPassword(recorded)

  appState.mainWindow?.webContents.send('new-recorded-step', step)

  // Capture trace step if trace dir is active
  if (!appState.activeTraceDir || !appState.recorderWebContentsId) return

  const traceStep: TraceStep = {
    id: randomUUID(),
    stepId: step.id,
    // The app names a secret step when it adds it, after this; the trace shows a placeholder
    command: renderStep(
      step.kind === 'type' && step.secret ? { ...step, secretName: 'RAIDER_SECRET_N' } : step,
      { testIdAttribute: appState.layout?.testIdAttribute }
    ),
    timestamp: Date.now(),
    url: data.pageUrl || '',
    elementInfo: {
      tagName: data.tagName,
      selector: data.selector,
      strategy: data.strategy,
      innerText: data.innerText,
      boundingRect: data.boundingRect
    }
  }
  const sendTrace = (extra: Partial<TraceStep> = {}): void => {
    appState.mainWindow?.webContents.send('new-trace-step', { ...traceStep, ...extra })
  }

  const screenshotPath = join(appState.activeTraceDir, `${traceStep.id}.jpg`)
  const wc = webContents.fromId(appState.recorderWebContentsId)
  if (!wc) {
    sendTrace()
    return
  }
  wc.capturePage()
    .then((nativeImage) => {
      writeFileSync(screenshotPath, nativeImage.toJPEG(60))
      sendTrace({ screenshotPath })
    })
    .catch(() => sendTrace())
}

export default recorderEvent
