// What an app file for an iPhone is, read without opening it.

import { createHash } from 'crypto'
import { createReadStream } from 'fs'
import { mkdtemp, readdir, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { systemProgram, type DeviceTools } from '../tools'

export interface IosApp {
  bundleId: string
  name: string
  /** A simulator's app can't be installed on an iPhone */
  forIphone: boolean
}

const BUNDLE_ID = /^[A-Za-z0-9][\w.-]{0,199}$/

/** One value of an Info.plist; '' when it isn't there. The file can hold data JSON has no word for. */
const plistValue = (tools: DeviceTools, plist: string, key: string): Promise<string> =>
  tools.run(systemProgram('plutil'), ['-extract', key, 'raw', '-o', '-', plist]).then(
    (value) => value.trim(),
    () => ''
  )

/** Gives `work` the app's folder; for an .ipa, a temporary one with only its Info.plist */
async function inApp<T>(
  tools: DeviceTools,
  path: string,
  work: (folder: string) => Promise<T>
): Promise<T | null> {
  if (!path.toLowerCase().endsWith('.ipa')) return work(path)
  const folder = await mkdtemp(join(tmpdir(), 'raider-ipa-'))
  try {
    const only = ['-qq', '-o', path, 'Payload/*.app/Info.plist', '-d', folder]
    await tools.run(systemProgram('unzip'), only)
    const payload = join(folder, 'Payload')
    const app = (await readdir(payload)).find((name) => name.endsWith('.app'))
    return app ? await work(join(payload, app)) : null
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** Null when it isn't an app Raider can read */
export async function readIosApp(tools: DeviceTools, path: string): Promise<IosApp | null> {
  try {
    return await inApp(tools, path, async (folder) => {
      const plist = join(folder, 'Info.plist')
      const [bundleId, shown, short, platform] = await Promise.all(
        [
          'CFBundleIdentifier',
          'CFBundleDisplayName',
          'CFBundleName',
          'CFBundleSupportedPlatforms.0'
        ].map((key) => plistValue(tools, plist, key))
      )
      if (!BUNDLE_ID.test(bundleId)) return null
      return { bundleId, name: shown || short || bundleId, forIphone: platform === 'iPhoneOS' }
    })
  } catch {
    return null
  }
}

/**
 * Tells one build from another. An app's signature covers all its files and is inside its
 * program, so for a folder that one file is enough.
 */
export async function appFingerprint(tools: DeviceTools, path: string): Promise<string> {
  let file = path
  if (!path.toLowerCase().endsWith('.ipa')) {
    const program = await plistValue(tools, join(path, 'Info.plist'), 'CFBundleExecutable')
    if (!program || /[/\\]/.test(program)) throw new Error('The app names no program')
    file = join(path, program)
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}
