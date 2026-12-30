import type { IphoneError } from '@shared/types/iphone'
import type { MobileOs } from '@shared/types/mobile'
import { capabilitiesPath, readSettingsFile } from '../deviceFiles'
import type { DeviceTools } from '../tools'
import { knownIphones } from './phones'
import { bringsAgent, readProjectRuby } from './projectLines'
import { iphoneSettings, realIphoneId } from './settings'

export interface Unprotected {
  reason: Extract<IphoneError, 'notChosen' | 'macOnly' | 'settingsUnreadable'>
  /** Its name, when it is plugged in */
  phone?: string
}

/**
 * The real iPhone that the tests would run on although nobody chose it in Raider: Appium would
 * delete the app on it before every test. One that this computer has never seen is another
 * computer's, whose Appium the project uses. No answer about that counts as seen.
 */
export async function unprotectedIphone(
  project: string,
  os: MobileOs,
  tools: DeviceTools
): Promise<Unprotected | null> {
  // The project's helpers let these two choose another system and device for one run
  const { RAIDER_PLATFORM, RAIDER_UDID } = tools.env
  if (os !== 'ios' && !/^\s*ios\s*$/i.test(RAIDER_PLATFORM ?? '')) return null
  const caps = (await readSettingsFile(capabilitiesPath(project))) ?? ''
  const ruby = await readProjectRuby(project)
  const mac = tools.platform === 'darwin'
  // Without a Mac, only such a project can run tests on an iPhone
  if (!mac && !bringsAgent(caps) && !ruby.bringsAgent) return null
  const settings = iphoneSettings(caps)
  if (!settings && /udid/i.test(caps)) return { reason: 'settingsUnreadable' }
  const named = (settings ?? []).filter(([name]) => name === 'udid').map(([, value]) => value)
  const real = (ids: unknown[]): string[] => ids.map(realIphoneId).filter(Boolean)
  const ids = real([RAIDER_UDID, ...named, ...ruby.iphoneIds])
  const possible = real(ruby.possibleIds)
  if (ids.length + possible.length === 0) return null
  // Nothing there can tell whose iPhone it is
  if (!mac) return { reason: 'macOnly' }
  const known = await knownIphones(tools)
  if (!known) return ids.length > 0 ? { reason: 'notChosen' } : null
  const phone = known.find(({ udid }) => [...ids, ...possible].includes(udid.toLowerCase()))
  return phone ? { reason: 'notChosen', phone: phone.name } : null
}
