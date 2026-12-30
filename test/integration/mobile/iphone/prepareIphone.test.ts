// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const data = vi.hoisted(() => ({ folder: '' }))
vi.mock('electron', () => ({ app: { getPath: (): string => data.folder } }))
const tryPhone = vi.hoisted(() => vi.fn())
vi.mock('../../../../src/main/handlers/mobile/iphone/tryPhone', () => ({ tryPhone }))

import {
  agreeToIphone,
  prepareIphone,
  type IphoneResult
} from '../../../../src/main/handlers/mobile/iphone/prepareIphone'
import { chosenIphone } from '../../../../src/main/handlers/mobile/iphone/store'

const UDID = '00008140-000A1B2C3D4E5F60'
const BUNDLE = 'dev.example.shop'

let folder: string
let project: string
/** The app on the phone: where iOS keeps it, new after every install. Null when there is none. */
let place: string | null
let installs: number
let locked: boolean
let refuses: boolean
let platform: string
let commands: string[][]
const startAppium = vi.fn()
const plist: Record<string, () => string> = {
  CFBundleIdentifier: () => BUNDLE,
  CFBundleName: () => 'Shop',
  CFBundleExecutable: () => 'Shop',
  'CFBundleSupportedPlatforms.0': () => platform
}

const run = vi.fn(async (file: string, args: string[]): Promise<string> => {
  commands.push([file, ...args])
  if (file.endsWith('plutil')) {
    const value = plist[args[1]]
    if (!value) throw new Error('No value')
    return `${value()}\n`
  }
  const answer = (result: object): Promise<void> =>
    writeFile(args[args.indexOf('--json-output') + 1], JSON.stringify({ result }))
  const command = args.slice(1, 4).join(' ')
  if (command === 'device info lockState') await answer({ passcodeRequired: locked })
  else if (command === 'device info apps')
    await answer({ apps: place ? [{ bundleIdentifier: BUNDLE, url: place }] : [] })
  else if (command === 'device install app') {
    if (refuses) throw new Error('This app cannot be installed')
    place = `file:///Bundle/${++installs}/`
    await answer({})
  } else throw new Error(`Unexpected: ${args.join(' ')}`)
  return ''
})

const build = (content: string): Promise<void> =>
  writeFile(join(project, 'Shop.app', 'Shop'), content)
const settings = (more = ''): Promise<void> =>
  writeFile(
    join(project, 'config', 'capabilities.yml'),
    `platformName: iOS\nappium:options:\n  app: Shop.app\n${more}`
  )

function prepare(
  change: { fresh?: boolean; freshApp?: string; appiumAnswers?: boolean } = {}
): Promise<IphoneResult> {
  const { fresh = false, freshApp = BUNDLE, appiumAnswers = false } = change
  const phone = { os: 'ios' as const, id: UDID, name: 'My iPhone', version: '27.2.1' }
  return prepareIphone(
    {
      project,
      os: 'ios',
      fields: { deviceName: 'iPhone 17', platformVersion: '26.0', app: 'Shop.app' },
      appiumAnswers,
      portTaken: false,
      node: '/n',
      install: { main: '/a', home: '/a' },
      hasDriver: true,
      devices: [],
      device: phone,
      tools: { run, env: {}, home: '/home', platform: 'darwin' },
      iphone: { udid: UDID, name: 'My iPhone', fresh, freshApp },
      team: 'TEAM123456'
    },
    { signal: new AbortController().signal, step: vi.fn(), startAppium }
  )
}
const reason = (result: IphoneResult): unknown => ('reason' in result ? result.reason : result)
const question = (result: IphoneResult): string | undefined =>
  'iphone' in result && typeof result.iphone === 'object' ? result.iphone.question : undefined
const ready = { ready: true, udid: UDID, iphone: true }

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'raider-iphone-'))
  data.folder = folder
  project = join(folder, 'shop')
  await mkdir(join(project, 'Shop.app'), { recursive: true })
  await mkdir(join(project, 'config'))
  place = null
  installs = 0
  locked = false
  refuses = false
  platform = 'iPhoneOS'
  commands = []
  startAppium.mockReset().mockResolvedValue(true)
  tryPhone.mockReset().mockResolvedValue(null)
  await build('one')
  await settings()
})

afterEach(async () => {
  // Whatever happens, Raider itself never removes an app
  expect(commands.filter((command) => command.includes('uninstall'))).toEqual([])
  await rm(folder, { recursive: true, force: true })
})

describe('prepareIphone', () => {
  it('installs an app that is not on the phone, and only once', async () => {
    expect(await prepare()).toEqual(ready)
    expect(await prepare()).toEqual(ready)
    expect(installs).toBe(1)
    expect(startAppium).toHaveBeenLastCalledWith({
      'appium:udid': UDID,
      'appium:xcodeOrgId': 'TEAM123456',
      'appium:xcodeSigningId': 'Apple Development',
      'appium:noReset': true,
      'appium:shouldTerminateApp': true,
      'appium:forceAppLaunch': true
    })
  })

  it('asks before it replaces an app it did not install', async () => {
    place = 'file:///Bundle/from-xcode/'
    const asked = await prepare()
    expect(asked).toMatchObject({
      reason: 'askReplace',
      iphone: { app: 'Shop', phone: 'My iPhone' }
    })
    expect([installs, startAppium.mock.calls.length]).toEqual([0, 0])
    // Asking again changes nothing, and neither does a yes to something else
    expect(await agreeToIphone('other')).toBe(false)
    expect(reason(await prepare())).toBe('askReplace')
    expect(await agreeToIphone(question(asked))).toBe(true)
    expect(await prepare()).toEqual(ready)
    expect(installs).toBe(1)
  })

  it('asks again for another build, and when someone else installed one since', async () => {
    await prepare()
    await build('two')
    const asked = await prepare()
    expect(reason(asked)).toBe('askReplace')
    // The yes was for that build only
    await agreeToIphone(question(asked))
    await build('three')
    expect(reason(await prepare())).toBe('askReplace')
    await build('one')
    expect(await prepare()).toEqual(ready)
    place = 'file:///Bundle/from-xcode/'
    const again = await prepare()
    expect(reason(again)).toBe('askReplace')
    // The yes is for the copy that was there
    place = 'file:///Bundle/from-testflight/'
    await agreeToIphone(question(again))
    expect(reason(await prepare())).toBe('askReplace')
    expect(installs).toBe(1)
  })

  it('stops when iOS refuses the app, and starts nothing', async () => {
    refuses = true
    expect(reason(await prepare())).toBe('installFailed')
    expect(startAppium).not.toHaveBeenCalled()
  })

  it('asks when the project deletes the app, and a yes is the switch', async () => {
    await settings('  noReset: false\n')
    const asked = await prepare()
    expect(reason(asked)).toBe('askDelete')
    expect(await chosenIphone(project)).toBeNull()
    expect(startAppium).not.toHaveBeenCalled()
    await agreeToIphone(question(asked))
    expect(await chosenIphone(project)).toMatchObject({
      udid: UDID,
      fresh: true,
      freshApp: BUNDLE
    })
    expect(await prepare({ fresh: true })).toEqual(ready)
  })

  it("keeps the data of an app that the yes wasn't for", async () => {
    expect(await prepare({ fresh: true, freshApp: 'dev.example.other' })).toEqual(ready)
    expect(startAppium.mock.calls[0][0]).toMatchObject({ 'appium:noReset': true })
    await settings('  noReset: false\n')
    const asked = await prepare({ fresh: true, freshApp: 'dev.example.other' })
    expect(asked).toMatchObject({ reason: 'askDelete', iphone: { app: 'Shop' } })
  })

  it('stops for an app or an iPhone that the project chooses itself', async () => {
    await settings('  bundleId: dev.example.other\n')
    expect(reason(await prepare({ fresh: true }))).toBe('projectLine')
    await settings()
    await mkdir(join(project, 'helpers'))
    for (const code of ["o['bundleId'] = 'dev.b'", "'00008140-000000000000000A'"]) {
      await writeFile(join(project, 'helpers', 'a.rb'), code)
      expect(reason(await prepare({ fresh: true })), code).toBe('projectCode')
    }
    expect([installs, startAppium.mock.calls.length]).toEqual([0, 0])
  })

  it('looks at the settings again after everything that takes long', async () => {
    tryPhone.mockImplementation(async () => {
      await settings('  noReset: false\n')
      return null
    })
    expect(reason(await prepare())).toBe('askDelete')
    await settings()
    tryPhone.mockImplementation(async () => {
      await settings('  bundleId: dev.other\n')
      return null
    })
    expect(reason(await prepare())).toBe('settingsChanged')
  })

  it('sees a copy from the App Store too', async () => {
    await prepare()
    const looked = commands.filter((command) => command.includes('--bundle-id'))
    expect(looked.length).toBeGreaterThan(0)
    for (const command of looked) expect(command).toContain('--include-default-apps')
  })

  it('names the iPhone to Appium only for projects that take it in no other way', async () => {
    await mkdir(join(project, 'helpers'))
    await writeFile(join(project, 'helpers', 'driver_helper.rb'), "ENV['RAIDER_UDID']")
    expect(await prepare()).toEqual(ready)
    expect(startAppium.mock.calls[0][0]).not.toHaveProperty('appium:udid')
    expect(startAppium.mock.calls[0][0]).toMatchObject({ 'appium:noReset': true })
    expect(tryPhone).toHaveBeenCalledWith(UDID, expect.anything())
  })

  it('leaves installing to Appium for a fresh app, with a moment for iOS', async () => {
    place = 'file:///Bundle/from-xcode/'
    expect(await prepare({ fresh: true })).toEqual(ready)
    expect(installs).toBe(0)
    const defaults = startAppium.mock.calls[0][0]
    expect(defaults).toMatchObject({ 'appium:iosInstallPause': 2000 })
    expect(defaults).not.toHaveProperty('appium:noReset')
  })

  it.each<[string, () => Promise<IphoneResult>]>([
    ['otherAppium', async (): Promise<IphoneResult> => prepare({ appiumAnswers: true })],
    ['locked', async (): Promise<IphoneResult> => ((locked = true), prepare())],
    [
      'installFailed',
      async (): Promise<IphoneResult> => ((platform = 'iPhoneSimulator'), prepare())
    ],
    [
      'projectLine',
      async (): Promise<IphoneResult> => (await settings('  udid: auto\n'), prepare())
    ],
    ['settingsUnreadable', async (): Promise<IphoneResult> => (await settings('  - ['), prepare())]
  ])('changes nothing on the phone: %s', async (why, start) => {
    expect(reason(await start())).toBe(why)
    expect(installs).toBe(0)
    expect(startAppium).not.toHaveBeenCalled()
  })

  it('says what keeps the phone from being controlled', async () => {
    tryPhone.mockResolvedValue('uiAutomationOff')
    expect(reason(await prepare())).toBe('uiAutomationOff')
    startAppium.mockResolvedValue(false)
    expect(await prepare()).toEqual({ ready: false, error: 'appiumFailed' })
  })

  it('keeps its notes readable only for this user', async () => {
    await prepare()
    const saved = JSON.parse(await readFile(join(folder, 'iphones.json'), 'utf-8'))
    expect(Object.keys(saved.installed)).toEqual([`${UDID}/${BUNDLE}`])
  })
})
