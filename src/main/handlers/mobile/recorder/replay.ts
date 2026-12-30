// Runs recorded steps on the phone, for recording after them.

import { setTimeout as sleep } from 'timers/promises'
import { describeStepEnglish, englishText } from '../../../../shared/describeStepEnglish'
import { elementName } from '../../../../shared/describeStep'
import { isValidSecretName, secretNameOf, withSecretNames } from '../../../../shared/secretSteps'
import type { ElementTarget, Step } from '../../../../shared/types/step'
import { saysExpected } from '../../../../shared/fieldSecrecy'
import type { Phone } from './phone'
import { WebDriverError } from './webdriver'

const POLL_MS = 200
const NOT_YET = ['no such element', 'stale element reference']

export interface ReplayOptions {
  timeoutMs: number
  signal: AbortSignal
  onProgress: (done: number, skipped: boolean) => void
  /** Before a tap, when what it is on is there */
  beforeTap?: (step: Step) => Promise<void> | undefined
}

export interface ReplayResult {
  success: boolean
  error?: string
  failedStepId?: string
  cancelled?: boolean
  skippedStepIds?: string[]
}

class StepFailed extends Error {}

export async function replayOnPhone(
  phone: Phone,
  recorded: Step[],
  { timeoutMs, signal, onProgress, beforeTap }: ReplayOptions
): Promise<ReplayResult> {
  /** Waits until `done` says yes; an element that isn't there answers with null */
  const until = async <T>(
    target: ElementTarget,
    done: (id: string | null) => Promise<T | false>
  ): Promise<T | false> => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      signal.throwIfAborted()
      try {
        const id = await phone.find(target).catch((error) => {
          if (error instanceof WebDriverError && error.code === NOT_YET[0]) return null
          throw error
        })
        const result = await done(id)
        if (result !== false) return result
      } catch (error) {
        // It went away between finding it and asking about it
        if (!(error instanceof WebDriverError && NOT_YET.includes(error.code))) throw error
      }
      if (Date.now() >= deadline) return false
      await sleep(POLL_MS, undefined, { signal })
    }
  }

  /** Like the runtime does before a click: visible and enabled */
  const ready = async (target: ElementTarget): Promise<string> => {
    const found = await until(target, async (id) =>
      id !== null && (await phone.isVisible(id)) && (await phone.isEnabled(id)) ? id : false
    )
    if (found) return found
    throw new StepFailed(englishText('recorder.step.notFound', { element: elementName(target) }))
  }

  const holds = async (target: ElementTarget, step: Step): Promise<boolean> => {
    const kind = step.kind === 'wait' ? step.until : step.kind === 'assert' ? step.check : null
    const expected = step.kind === 'assert' ? (step.expected ?? '') : ''
    return (
      (await until(target, async (id): Promise<true | false> => {
        if (kind === 'hidden' || kind === 'notDisplayed') {
          return id === null || !(await phone.isVisible(id))
        }
        if (id === null) return false
        if (kind === 'visible' || kind === 'displayed') return phone.isVisible(id)
        if (kind === 'enabled') return phone.isEnabled(id)
        return saysExpected(await phone.text(id), expected, kind === 'textIncludes')
      })) === true
    )
  }

  /** Before a swipe, which would type on the keys. It could be closed when this was recorded. */
  const closeKeyboard = async (): Promise<void> => {
    if ((await phone.hideKeyboard()) === 'stuck') {
      throw new StepFailed(englishText('recorder.step.keyboardOpen'))
    }
  }

  /** False for a step that can't be run here */
  const run = async (step: Step): Promise<boolean> => {
    switch (step.kind) {
      case 'openApp':
        // It has just been opened
        return true
      case 'click': {
        let id = await ready(step.element)
        const looking = beforeTap?.(step)
        if (looking) {
          await looking
          // The app went on meanwhile
          id = await ready(step.element)
        }
        await phone.tap(id)
        return true
      }
      case 'type': {
        const name = secretNameOf(step)
        if (step.secret && !isValidSecretName(name)) {
          throw new StepFailed(englishText('recorder.step.secretNameRefused', { name }))
        }
        const text = step.secret ? process.env[name] : step.text
        if (text === undefined) {
          throw new StepFailed(englishText('recorder.step.secretMissing', { name }))
        }
        await phone.clear(await ready(step.element))
        if (text !== '') await phone.type(await ready(step.element), text)
        return true
      }
      case 'swipe':
        if (step.closesKeyboard) await closeKeyboard()
        await phone.swipe(step.direction, step.element ? await ready(step.element) : null)
        return true
      case 'scrollTo':
        if (step.closesKeyboard) await closeKeyboard()
        await phone.scrollTo(step.element, step.container)
        return true
      case 'back':
        await phone.back()
        return true
      case 'wait':
      case 'assert':
        if (!step.element) return false
        if (!(await holds(step.element, step))) {
          throw new StepFailed(englishText('recorder.step.checkFailed'))
        }
        return true
      default:
        return false
    }
  }

  const steps = withSecretNames(recorded)
  const skippedStepIds: string[] = []
  for (const [index, step] of steps.entries()) {
    try {
      signal.throwIfAborted()
      const ran = await run(step)
      if (!ran) skippedStepIds.push(step.id)
      onProgress(index + 1, !ran)
    } catch (error) {
      if (signal.aborted) return { success: false, cancelled: true }
      // Appium's own words can hold anything, and mean nothing to most people
      const why = error instanceof StepFailed ? error.message : englishText('recorder.step.notDone')
      return {
        success: false,
        error: `Step ${index + 1} (${describeStepEnglish(step)}): ${why}`,
        failedStepId: step.id,
        skippedStepIds
      }
    }
  }
  return { success: true, skippedStepIds }
}
