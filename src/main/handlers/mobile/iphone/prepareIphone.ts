// Gets a real iPhone ready for a run. Whatever could cost someone their app's data or needs their
// yes ends it before anything is changed, and Run anyway doesn't get past any of it.

import { createHash } from 'crypto'
import { resolve } from 'path'
import type { IphoneChoice, IphoneDetail, IphoneError } from '@shared/types/iphone'
import type { PrepareError, PrepareStep } from '@shared/types/mobile'
import { safeWarn } from '../../../utils/safeLog'
import type { MobileFindings } from '../checkMobileReady'
import { capabilitiesPath, readSettingsFile } from '../deviceFiles'
import { readIosApp } from './appFile'
import { appiumDefaults } from './defaults'
import { installApp, planInstall } from './install'
import { isLocked, knownIphones } from './phones'
import { readProjectLines, readProjectRuby } from './projectLines'
import { saveChoice } from './store'
import { tryPhone } from './tryPhone'

export type IphoneResult =
  | { ready: true; udid: string; iphone: true }
  | { ready: false; error: 'iphone'; reason: IphoneError; iphone: IphoneDetail }
  | { ready: false; error: PrepareError }

export interface IphoneOptions {
  signal: AbortSignal
  step: (name: PrepareStep, device?: string) => void
  /** Starts Raider's own Appium with these defaults; false when it doesn't start */
  startAppium: (defaults: Record<string, unknown>) => Promise<boolean>
}

type Question = { kind: 'replace' } | { kind: 'delete'; project: string; choice: IphoneChoice }
// What was asked, by the id the window gives back; and the replacements that got a yes
const asked = new Map<string, Question>()
const agreed = new Set<string>()

const idOf = (...parts: string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/** 'answer-iphone-question': the user's yes, to exactly what was asked. False for anything else. */
export async function agreeToIphone(id: unknown): Promise<boolean> {
  const question = typeof id === 'string' ? asked.get(id) : undefined
  if (typeof id !== 'string' || !question) return false
  asked.delete(id)
  if (question.kind === 'replace') agreed.add(id)
  // The same as the switch in the device settings, which then shows it
  else await saveChoice(question.project, question.choice)
  return true
}

export async function prepareIphone(
  found: MobileFindings & { iphone: IphoneChoice; team: string },
  { signal, step, startAppium }: IphoneOptions
): Promise<IphoneResult> {
  const { project, tools, fields, iphone: choice, team } = found
  const { udid } = choice
  const phone = found.device?.name ?? choice.name
  const stop = (reason: IphoneError, more: IphoneDetail = {}): IphoneResult => ({
    ready: false,
    error: 'iphone',
    reason,
    iphone: { phone, ...more }
  })

  // One that Raider didn't start can't be told to keep the app
  if (found.appiumAnswers) return stop('otherAppium')

  const path = resolve(project, fields.app.replace(/^~(?=\/)/, tools.home))
  const app = await readIosApp(tools, path)
  signal.throwIfAborted()
  if (!app?.forIphone) return stop('installFailed')
  const { bundleId } = app
  // The yes was for one app. The project can have another one since, from a teammate say: that
  // one's data stays, and the switch in the device settings is off for it
  const fresh = choice.fresh && choice.freshApp === bundleId

  const ruby = await readProjectRuby(project)
  const another = (id: string): boolean => id.toLowerCase() !== udid.toLowerCase()
  const possible = ruby.possibleIds.filter(another)
  const known = possible.length > 0 ? await knownIphones(tools) : []
  const otherPhone =
    ruby.iphoneIds.find(another) ??
    possible.find(
      (id) => !known || known.some((one) => one.udid.toLowerCase() === id.toLowerCase())
    )
  const code = ruby.otherApp || otherPhone
  if (code) return stop('projectCode', { line: code.slice(0, 120) })
  const lookAtSettings = async (): Promise<IphoneResult | null> => {
    const text = (await readSettingsFile(capabilitiesPath(project))) ?? ''
    const lines = readProjectLines(text, { udid, fresh, app: fields.app, bundleId })
    if (lines.state === 'unreadable') return stop('settingsUnreadable')
    if (lines.state === 'line') return stop('projectLine', { line: lines.line })
    if (fresh || (lines.state === 'fine' && !ruby.resets)) return null
    const question = idOf('delete', project, udid, bundleId)
    const agreedChoice = { ...choice, fresh: true, freshApp: bundleId }
    asked.set(question, { kind: 'delete', project, choice: agreedChoice })
    return stop('askDelete', { app: app.name, question })
  }
  const stopped = await lookAtSettings()
  if (stopped) return stopped

  if (await isLocked(tools, udid, signal)) return stop('locked')

  // With a fresh app for every test, Appium installs it itself
  if (!fresh) {
    try {
      const plan = await planInstall(tools, udid, path, app, signal)
      // For this build, over the copy that is there now
      const question = idOf('replace', udid, bundleId, plan.fingerprint, plan.place)
      if (plan.action === 'replace' && !agreed.delete(question)) {
        asked.set(question, { kind: 'replace' })
        return stop('askReplace', { app: app.name, question })
      }
      if (plan.action !== 'nothing') {
        step('installingApp', phone)
        await installApp(tools, udid, path, app, plan.fingerprint, signal)
      }
    } catch (error) {
      signal.throwIfAborted()
      safeWarn('Installing the app failed:', error instanceof Error ? error.message : error)
      return stop('installFailed', { app: app.name })
    }
  }

  step('startingAppium')
  if (!(await startAppium(appiumDefaults({ udid, fresh }, team, ruby.takesDevice))))
    return { ready: false, error: 'appiumFailed' }
  step('preparingIphone', phone)
  const problem = await tryPhone(udid, signal)
  if (problem) return stop(problem)
  // All that can take minutes, so once more: the tests read the file as it is now
  const changed = await lookAtSettings()
  if (changed && 'reason' in changed && changed.reason === 'projectLine')
    return stop('settingsChanged')
  return changed ?? { ready: true, udid, iphone: true }
}
