// Puts the tested app on an iPhone, over the one that is there, whose data then stays. Nothing
// here ever deletes an app.

import type { DeviceTools } from '../tools'
import { appFingerprint, type IosApp } from './appFile'
import { at, devicectl, text } from './devicectl'
import { installedByRaider, saveInstalled } from './store'

const INSTALL_MS = 5 * 60_000

/** Where iOS keeps the app; null when it isn't on the phone */
export async function placeOnPhone(
  tools: DeviceTools,
  udid: string,
  bundleId: string,
  signal: AbortSignal
): Promise<string | null> {
  // Without the last one, a copy from the App Store or TestFlight would look like none at all
  const only = ['--bundle-id', bundleId, '--include-default-apps']
  const args = ['device', 'info', 'apps', '--device', udid, ...only]
  const apps = at(await devicectl(tools, args, { signal }), 'apps')
  if (!Array.isArray(apps)) throw new Error('No list of apps')
  const app = apps.find((entry) => at(entry, 'bundleIdentifier') === bundleId)
  if (!app) return null
  const place = text(at(app, 'url'))
  if (!place) throw new Error('No place of the app')
  return place
}

export interface InstallPlan {
  /** nothing: the phone has this very build. replace: another copy is there. */
  action: 'nothing' | 'install' | 'replace'
  fingerprint: string
  /** Where the copy on the phone is; '' when there is none */
  place: string
}

export async function planInstall(
  tools: DeviceTools,
  udid: string,
  path: string,
  { bundleId }: IosApp,
  signal: AbortSignal
): Promise<InstallPlan> {
  const [fingerprint, place, last] = await Promise.all([
    appFingerprint(tools, path),
    placeOnPhone(tools, udid, bundleId, signal),
    installedByRaider(udid, bundleId)
  ])
  if (place === null) return { action: 'install', fingerprint, place: '' }
  // Raider's own copy, when nobody installed another one since
  const same = last?.place === place && last.fingerprint === fingerprint
  return { action: same ? 'nothing' : 'replace', fingerprint, place }
}

export async function installApp(
  tools: DeviceTools,
  udid: string,
  path: string,
  { bundleId }: IosApp,
  fingerprint: string,
  signal: AbortSignal
): Promise<void> {
  const options = { signal, timeoutMs: INSTALL_MS }
  await devicectl(tools, ['device', 'install', 'app', '--device', udid, path], options)
  const place = await placeOnPhone(tools, udid, bundleId, signal)
  if (place) await saveInstalled(udid, bundleId, { fingerprint, place })
}
