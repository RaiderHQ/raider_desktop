// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ BrowserWindow: class {}, app: { getPath: (): string => '/' } }))
vi.mock('../../../src/main/utils/safeExec', () => ({
  safeExec: vi.fn().mockResolvedValue({ stdout: '{"examples":[]}', stderr: '', exitCode: 0 })
}))

const chosenIphone = vi.hoisted(() => vi.fn())
vi.mock('../../../src/main/handlers/mobile/iphone/store', () => ({ chosenIphone }))

import type { MobileCheckId } from '@shared/types/mobile'
import type { PortState } from '../../../src/main/handlers/mobile/appiumStatus'
import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import {
  checkMobileReady,
  checkMobileReadyHandler,
  type ReadyOptions
} from '../../../src/main/handlers/mobile/checkMobileReady'
import { queueConfigWrite } from '../../../src/main/handlers/config/projectSettings'
import { fakeTools, installed, nodeFolder, program } from './fakePrograms'

const fields = (device: string, version: string, app: string, indent = '  '): string =>
  [`deviceName: '${device}'`, `platformVersion: '${version}'`, `app: '${app}'`]
    .map((line) => `${indent}${line}\n`)
    .join('')
const ios = (app = 'Shop.app', device = 'iPhone 17', version = '26.0'): string =>
  `platformName: 'iOS'\nappium:options:\n${fields(device, version, app)}`
const android = (app = 'shop.apk', device = 'Pixel 9'): string =>
  `platformName: 'Android'\nappium:options:\n${fields(device, '15', app)}`

let root: string
let project: string
let port: PortState
let own: boolean
let simulators: Array<{ name: string; udid: string }>
let nodeVersion: string
let env: NodeJS.ProcessEnv

const run = async (file: string, args: string[]): Promise<string> => {
  if (file.endsWith('/node')) return nodeVersion
  if (file.endsWith('xcode-select')) return '/Applications/Xcode.app/Contents/Developer'
  if (file.endsWith('xcrun')) {
    return JSON.stringify({
      devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-0': simulators }
    })
  }
  if (args[0] === '-list-avds') return 'Pixel_9\n'
  if (file.endsWith('java_home')) throw new Error('none')
  return ''
}

const options = (): ReadyOptions => ({
  tools: fakeTools(root, run, env),
  ownFolder: join(root, 'appium'),
  portState: async () => port,
  ownServer: () => own
})

/** The problems found, as `id: problem` */
const problems = async (): Promise<string[]> => {
  const { ready, checks } = await checkMobileReady(project, options())
  const found = checks.flatMap((c) => (c.ok ? [] : [`${c.id}: ${c.problem}`]))
  expect(ready).toBe(found.length === 0)
  return found
}
const ids = async (): Promise<MobileCheckId[]> =>
  (await checkMobileReady(project, options())).checks.map(({ id }) => id)

async function writeCaps(text: string): Promise<void> {
  await mkdir(join(project, 'config'), { recursive: true })
  await writeFile(join(project, 'config', 'capabilities.yml'), text)
}

beforeEach(async () => {
  chosenIphone.mockReset().mockResolvedValue(null)
  root = await mkdtemp(join(tmpdir(), 'mobile-ready-'))
  project = join(root, 'my project')
  await mkdir(join(project, 'Shop.app'), { recursive: true })
  await writeFile(join(project, 'shop.apk'), 'x')
  port = 'free'
  own = false
  simulators = [{ name: 'iPhone 17', udid: 'U1' }]
  nodeVersion = 'v24.0.0'
  env = {}
  await nodeFolder(root)
  await installed(join(root, 'appium'), 'appium')
  await installed(join(root, 'appium'), 'appium-xcuitest-driver')
  await writeCaps(ios())
})
afterEach(async () => {
  await setActiveProject(null)
  await rm(root, { recursive: true, force: true })
})

describe('with a real iPhone chosen', () => {
  beforeEach(() => chosenIphone.mockResolvedValue({ udid: 'I1', name: 'My iPhone', fresh: false }))
  const answer = async (): Promise<unknown> => {
    const { ready, iphone, checks } = await checkMobileReady(project, options())
    return { ready, iphone, problems: checks.flatMap((c) => (c.ok ? [] : [c.problem])) }
  }

  it('says what is missing for it, not for a simulator', async () => {
    expect(await problems()).toEqual([
      'device: notConnected',
      'signing: noCertificate',
      'app: unreadable'
    ])
    expect(await answer()).toMatchObject({ iphone: true })
  })

  it('is never ready, and says so, when the settings do not say what the tests do', async () => {
    const stopped = { ready: false, iphone: true, problems: ['noPlatform'] }
    await writeCaps('appium:options:\n  app: Shop.app\n')
    expect(await answer()).toEqual(stopped)
    await rm(join(project, 'config', 'capabilities.yml'))
    expect(await answer()).toEqual(stopped)
  })

  it('does not count for Android', async () => {
    await writeCaps(android())
    expect(await answer()).not.toHaveProperty('iphone', true)
  })
})

describe('checkMobileReady', () => {
  it('is ready, with what each platform needs', async () => {
    expect(await problems()).toEqual([])
    expect(await ids()).toEqual(['appium', 'driver', 'xcode', 'device', 'app'])
    await writeCaps(android())
    expect(await ids()).toEqual(['appium', 'driver', 'androidTools', 'java', 'device', 'app'])
  })

  it('says that the file names another device, which is no reason not to run', async () => {
    const told = async (): Promise<unknown> => await checkMobileReady(project, options())
    expect(await told()).not.toHaveProperty('otherDevice')
    await writeCaps(`${ios()}  udid: '00008110-000A'\n`)
    expect(await told()).toMatchObject({ ready: true, otherDevice: true })
    await writeCaps(`${ios()}  udid: U1\n`)
    expect(await told()).not.toHaveProperty('otherDevice')
  })

  it('says what Appium lacks', async () => {
    nodeVersion = 'v18.0.0'
    expect(await problems()).toEqual(['appium: noNode'])
    nodeVersion = 'v24.0.0'
    port = 'other'
    expect(await problems()).toEqual(['appium: portTaken'])
    port = 'free'
    await rm(join(root, 'appium', 'node_modules', 'appium-xcuitest-driver'), { recursive: true })
    expect(await problems()).toEqual(['driver: notInstalled'])
  })

  it("takes the user's running Appium as it is, but knows what its own one lacks", async () => {
    port = 'appium'
    await rm(join(root, 'appium'), { recursive: true })
    expect(await problems()).toEqual([])
    own = true
    expect(await problems()).toContain('driver: notInstalled')
  })

  it('looks for the Android tools, Java and the emulator', async () => {
    env = { ANDROID_HOME: join(root, 'sdk'), JAVA_HOME: join(root, 'jdk') }
    await writeCaps(android())
    await installed(join(root, 'appium'), 'appium-uiautomator2-driver')
    const before = await problems()
    expect(before).toContain('androidTools: missing')
    expect(before).toContain('device: noneFound')
    await program(join(root, 'sdk', 'platform-tools', 'adb'))
    await program(join(root, 'sdk', 'emulator', 'emulator'))
    await program(join(root, 'jdk', 'bin', 'java'))
    const avd = join(root, '.android', 'avd', 'Pixel_9.avd')
    await mkdir(avd, { recursive: true })
    await writeFile(
      join(avd, 'config.ini'),
      'avd.ini.displayname=Pixel 9\nimage.sysdir.1=system-images/android-35/x/\n'
    )
    expect(await problems()).toEqual([])
    // An emulator of the file's own is the chosen one or another
    await writeCaps(`${android()}  avd: Pixel_9\n`)
    expect(await checkMobileReady(project, options())).not.toHaveProperty('otherDevice')
    await writeCaps(`${android()}  udid: R58M123ABC\n`)
    expect(await checkMobileReady(project, options())).toHaveProperty('otherDevice', true)
    await writeCaps(android())
  })

  it('says when the device is not on this computer, which a real phone never is', async () => {
    await writeCaps(ios('Shop.app', 'My iPhone', '26.1'))
    const { checks } = await checkMobileReady(project, options())
    expect(checks.find(({ id }) => id === 'device')).toEqual({
      id: 'device',
      ok: false,
      detail: 'My iPhone (26.1)',
      problem: 'notFound'
    })
    simulators = []
    expect(await problems()).toEqual(['device: noneFound'])
    await writeCaps(ios('Shop.app', ''))
    expect(await problems()).toEqual(['device: notChosen'])
  })

  it('looks for the app file, in the project or anywhere else', async () => {
    await writeCaps(ios('gone.app'))
    expect(await problems()).toEqual(['app: missing'])
    await writeCaps(ios(''))
    expect(await problems()).toEqual(['app: notChosen'])
    await writeCaps(ios(join(project, 'Shop.app')))
    expect(await problems()).toEqual([])
    await writeCaps(ios('~/my project/Shop.app'))
    expect(await problems()).toEqual([])
  })

  it('checks the platform that cross-platform runs on', async () => {
    await writeCaps(
      `ios:\n  platformName: 'iOS'\n  appium:options:\n${fields('iPhone 17', '26.0', 'Shop.app', '    ')}` +
        `android:\n  platformName: 'Android'\n  appium:options:\n${fields('Pixel 9', '15', 'gone.apk', '    ')}`
    )
    await writeFile(join(project, 'config', 'config.yml'), 'platform: android\n')
    expect(await problems()).toContain('app: missing')
    await writeFile(join(project, 'config', 'config.yml'), 'platform: ios\n')
    expect(await problems()).toEqual([])
  })

  it('asks for the platform when the settings name none', async () => {
    const both =
      `ios:\n  appium:options:\n${fields('iPhone 17', '26.0', 'Shop.app', '    ')}` +
      `android:\n  appium:options:\n${fields('Pixel 9', '15', 'shop.apk', '    ')}`
    for (const [caps, config] of [
      [both, ''],
      [both, 'platform: windows\n'],
      ["platformName: 'Windows'\nappium:options:\n  app: 'x'\n", ''],
      ['nothing here', '']
    ]) {
      await writeCaps(caps)
      await writeFile(join(project, 'config', 'config.yml'), config)
      expect(await problems()).toEqual(['device: noPlatform'])
    }
  })

  it('waits for a save that is still being written', async () => {
    await writeCaps(ios('old.app'))
    void queueConfigWrite(project, async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
      await writeCaps(ios())
    })
    expect(await problems()).toEqual([])
  })

  it('has nothing to check on BrowserStack, or in a project that is not mobile', async () => {
    const nothing = { ready: true, checks: [] }
    env = { TEST_ENV: 'browserstack' }
    expect(await checkMobileReady(project, options())).toEqual(nothing)
    env = {}
    await rm(join(project, 'config'), { recursive: true })
    expect(await checkMobileReady(project, options())).toEqual(nothing)
  })
})

describe('checkMobileReadyHandler', () => {
  it('rejects a path that is not the active project', async () => {
    await setActiveProject(join(root, 'elsewhere'))
    expect(await checkMobileReadyHandler(project)).toEqual({ error: 'This project is not open.' })
    expect(await checkMobileReadyHandler(42)).toEqual({ error: 'This project is not open.' })
  })

  it('says the project could not be checked on an unexpected error', async () => {
    await rm(join(project, 'config'), { recursive: true })
    await mkdir(join(project, 'config', 'capabilities.yml'), { recursive: true })
    await setActiveProject(project)
    expect(await checkMobileReadyHandler(project, options())).toEqual({
      error: "Couldn't check this project."
    })
  })
})
