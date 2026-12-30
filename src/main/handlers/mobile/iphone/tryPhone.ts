// Opens a session without an app, so that what is still wrong with the phone shows before any
// test runs. The first time it also builds and installs what controls the phone.

import type { IphoneError } from '@shared/types/iphone'
import { safeWarn } from '../../../utils/safeLog'
import { STARTUP } from '../recorder/capabilities'
import { Phone } from '../recorder/phone'

const CAUSES: Array<[RegExp, IphoneError]> = [
  [/enabling automation mode|UI Automation/i, 'uiAutomationOff'],
  [/passcode|is locked|device was not, or could not be, unlocked|unlock .* to continue/i, 'locked'],
  [/code 65|provisioning profile|code sign|No signing|xcodeOrgId/i, 'signingFailed']
]

export const causeOf = (message: string): IphoneError =>
  CAUSES.find(([words]) => words.test(message))?.[1] ?? 'failed'

/** Null when the phone can be controlled */
export async function tryPhone(udid: string, signal: AbortSignal): Promise<IphoneError | null> {
  signal.throwIfAborted()
  const opened = Phone.open('ios', {
    platformName: 'iOS',
    'appium:automationName': 'XCUITest',
    'appium:udid': udid,
    ...Object.fromEntries(
      Object.entries(STARTUP.ios).map(([name, value]) => [`appium:${name}`, value])
    )
  }).then((phone) => phone.close())
  const aborted = new Promise<never>((_resolve, reject) => {
    // The session itself still ends as soon as it is there
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  try {
    await Promise.race([opened, aborted])
    return null
  } catch (error) {
    signal.throwIfAborted()
    const message = error instanceof Error ? error.message : String(error)
    safeWarn('Controlling the iPhone failed:', message.slice(0, 500))
    return causeOf(message)
  }
}
