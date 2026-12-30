// What a project's own settings would do to the app on a real iPhone. They win over everything
// Raider gives Appium, even when they are empty, so they are read before every run.

import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { otherAppIn } from './otherApp'
import { iphoneSettings } from './settings'

export type ProjectLines =
  | { state: 'fine' }
  /** The app and its data are deleted before every test */
  | { state: 'deletes' }
  /** Raider can't work with this setting on an iPhone */
  | { state: 'line'; line: string }
  | { state: 'unreadable' }

// The value each must have, when it is there. Anything else counts as the opposite: Ruby and
// Appium read some words, such as yes and off, in their own ways
const RESTART = ['shouldTerminateApp', 'forceAppLaunch']

export interface Prepared {
  /** The chosen iPhone */
  udid: string
  /** The user wants the app deleted before every test */
  fresh: boolean
  /** The app file, as in the settings, and the id of the app in it */
  app: string
  bundleId: string
}

export function readProjectLines(
  capsText: string,
  { udid, fresh, app, bundleId }: Prepared
): ProjectLines {
  const settings = iphoneSettings(capsText)
  if (!settings) return { state: 'unreadable' }
  const line = (name: string, value: unknown): ProjectLines => ({
    state: 'line',
    line: `${name}: ${typeof value === 'object' && value !== null ? '…' : (value ?? '')}`.trim()
  })
  for (const [name, value] of settings) {
    if (name === 'udid' && String(value ?? '').toLowerCase() !== udid.toLowerCase())
      return line(name, value)
    // Appium would open, and delete, another app than the one that was looked at
    if (name === 'bundleId' && value !== bundleId) return line(name, value)
    if (name === 'app' && value !== app) return line(name, value)
    // Appium would neither delete nor install anything, so the tests could use an old build
    if (fresh && name === 'noReset' && value !== false) return line(name, value)
    // Appium installs these too, whatever is on the phone
    if (name === 'otherApps') return line(name, value)
    if (!fresh && RESTART.includes(name) && value !== true) return line(name, value)
  }
  const deletes = settings.some(
    ([name, value]) =>
      (name === 'noReset' && value !== true) || (name === 'fullReset' && value !== false)
  )
  return { state: deletes && !fresh ? 'deletes' : 'fine' }
}

// The project's Ruby sets one of them, and not plainly to what keeps the app, or deletes it itself
const IN_RUBY =
  /\bno_?reset\b(?!['"\]\s:=>]*true\b)|\bfull_?reset\b(?!['"\]\s:=>]*false\b)|\b(remove|uninstall|clear)_?app\b/i

const IPHONE_ID = /\b[0-9a-f]{8}-[0-9a-f]{16}\b/gi
// Older iPhones' ids look like a commit's
const OLD_ID = /\b[0-9a-f]{40}\b/gi
const DEVICE = /udid|device|phone/i
const OWN_AGENT = /use_?preinstalled_?wda|web_?driver_?agent_?url/i

export const withoutComments = (text: string): string => text.replace(/^\s*#.*$/gm, '')

/** It brings its own control app for the iPhone, which works without a Mac too */
export const bringsAgent = (text: string): boolean => OWN_AGENT.test(withoutComments(text))

// Other people's code, and what tests leave behind
const NOT_ITS_OWN = ['vendor', 'node_modules', 'tmp', 'log', 'coverage']

/** All the project's own Ruby. It can keep its helpers anywhere. */
async function rubyFiles(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true })
  const found = await Promise.all(
    entries.map(async (entry): Promise<string[]> => {
      const path = join(folder, entry.name)
      if (entry.isDirectory())
        return entry.name.startsWith('.') || NOT_ITS_OWN.includes(entry.name) ? [] : rubyFiles(path)
      return entry.name.endsWith('.rb') ? [withoutComments(await readFile(path, 'utf-8'))] : []
    })
  )
  return found.flat()
}

export interface ProjectRuby {
  /** It changes what Appium does with the app */
  resets: boolean
  /** The code that gives Appium an app of its own; '' when there is none */
  otherApp: string
  /** Ids of real iPhones in it */
  iphoneIds: string[]
  /** What could be one, or a commit's id */
  possibleIds: string[]
  bringsAgent: boolean
  /** Its picture of a failure is taken without a look at which app is open */
  picturesShowOtherApps: boolean
  /** It takes the device from RAIDER_UDID */
  takesDevice: boolean
}

export async function readProjectRuby(project: string): Promise<ProjectRuby> {
  const files = await rubyFiles(project)
  const lines = files.flatMap((ruby) => ruby.split('\n'))
  const has = (word: string): boolean => files.some((ruby) => ruby.includes(word))
  return {
    resets: files.some((ruby) => IN_RUBY.test(ruby)),
    otherApp: files.map(otherAppIn).find(Boolean) ?? '',
    iphoneIds: lines.flatMap((line) => [
      ...(line.match(IPHONE_ID) ?? []),
      ...(DEVICE.test(line) ? (line.match(OLD_ID) ?? []) : [])
    ]),
    possibleIds: lines.flatMap((line) => (DEVICE.test(line) ? [] : (line.match(OLD_ID) ?? []))),
    bringsAgent: files.some(bringsAgent),
    picturesShowOtherApps: !has('mobile: activeAppInfo'),
    takesDevice: has('RAIDER_UDID')
  }
}
