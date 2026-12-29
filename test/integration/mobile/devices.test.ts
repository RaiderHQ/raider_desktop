import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { MobileDevice } from '@shared/types/mobile'
import {
  androidRelease,
  listDevices,
  listMobileDevicesHandler,
  matchDevice,
  parseSimulators
} from '../../../src/main/handlers/mobile/devices'
import { findAndroidSdk } from '../../../src/main/handlers/mobile/tools'

const SIMCTL = JSON.stringify({
  devices: {
    'com.apple.CoreSimulator.SimRuntime.watchOS-26-0': [
      { name: 'Apple Watch', udid: 'W1', isAvailable: true }
    ],
    'com.apple.CoreSimulator.SimRuntime.iOS-9-3': [
      { name: 'iPhone 6', udid: 'A1', isAvailable: true }
    ],
    'com.apple.CoreSimulator.SimRuntime.iOS-26-0': [
      { name: 'iPhone 17 Pro', udid: 'A2', isAvailable: true, state: 'Shutdown' },
      { name: 'iPhone 17', udid: 'A3', isAvailable: false },
      { name: 5, udid: 'A4' },
      null
    ]
  }
})

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'devices-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

async function addEmulatorProgram(sdk: string): Promise<string> {
  await mkdir(join(sdk, 'emulator'), { recursive: true })
  const program = join(sdk, 'emulator', 'emulator')
  await writeFile(program, '')
  await chmod(program, 0o755)
  return program
}

describe('iOS simulators', () => {
  it('lists the available iPhones and iPads, newest iOS first', () => {
    expect(parseSimulators(SIMCTL)).toEqual([
      { os: 'ios', id: 'A2', name: 'iPhone 17 Pro', version: '26.0' },
      { os: 'ios', id: 'A1', name: 'iPhone 6', version: '9.3' }
    ])
  })

  it('looks for the developer tools before it asks them', async () => {
    const run = vi.fn(async (file: string) => (file.endsWith('xcrun') ? SIMCTL : '/Xcode'))
    expect(await listDevices('ios', { run, platform: 'darwin' })).toHaveLength(2)
    expect(run.mock.calls).toEqual([
      ['/usr/bin/xcode-select', ['-p']],
      ['/usr/bin/xcrun', ['simctl', 'list', 'devices', 'available', '--json']]
    ])
  })

  it('is empty without the tools, and never opens the dialog that installs them', async () => {
    const run = vi.fn().mockRejectedValue(new Error('no developer tools'))
    expect(await listDevices('ios', { run, platform: 'darwin' })).toEqual([])
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('is empty for an answer it cannot read, and off a Mac', async () => {
    const run = vi.fn().mockResolvedValue('not json')
    expect(await listDevices('ios', { run, platform: 'darwin' })).toEqual([])
    run.mockClear()
    expect(await listDevices('ios', { run, platform: 'linux' })).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })
})

describe('Android emulators', () => {
  it('finds the program in ANDROID_HOME first, then in the usual folder', async () => {
    expect(await findAndroidSdk({ env: {}, home })).toBeNull()
    const usual = await addEmulatorProgram(join(home, 'Library', 'Android', 'sdk'))
    expect((await findAndroidSdk({ env: { ANDROID_HOME: 'relative' }, home }))?.emulator).toBe(
      usual
    )
    const own = await addEmulatorProgram(join(home, 'own'))
    expect(
      (await findAndroidSdk({ env: { ANDROID_HOME: join(home, 'own') }, home }))?.emulator
    ).toBe(own)
  })

  it('reads the name and Android version of each, wherever it is kept', async () => {
    const program = await addEmulatorProgram(join(home, 'Library', 'Android', 'sdk'))
    const avds = join(home, '.android', 'avd')
    await mkdir(join(avds, 'Pixel_9.avd'), { recursive: true })
    await writeFile(
      join(avds, 'Pixel_9.avd', 'config.ini'),
      'avd.ini.displayname=Pixel 9\nimage.sysdir.1=system-images/android-35/google_apis/arm64-v8a/\n'
    )
    await mkdir(join(home, 'elsewhere'))
    await writeFile(join(avds, 'Old.ini'), `path=${join(home, 'elsewhere')}\r\n`)
    await writeFile(
      join(home, 'elsewhere', 'config.ini'),
      'image.sysdir.1 = system-images/android-37.0/x/\r\n'
    )
    const run = vi
      .fn()
      .mockResolvedValue('INFO    | Storing crashdata in: /tmp\nPixel_9\nOld\nBare\n\n')
    expect(await listDevices('android', { run, home, env: {} })).toEqual([
      { os: 'android', id: 'Old', name: 'Old', version: '17' },
      { os: 'android', id: 'Pixel_9', name: 'Pixel 9', version: '15' },
      { os: 'android', id: 'Bare', name: 'Bare', version: '' }
    ])
    expect(run).toHaveBeenCalledWith(program, ['-list-avds'])
  })

  it('is empty without the tools, or when they fail', async () => {
    const run = vi.fn().mockRejectedValue(new Error('broken'))
    expect(await listDevices('android', { run, home, env: {} })).toEqual([])
    expect(run).not.toHaveBeenCalled()
    await addEmulatorProgram(join(home, 'Library', 'Android', 'sdk'))
    expect(await listDevices('android', { run, home, env: {} })).toEqual([])
  })

  it.each([
    [20, ''],
    [28, '9'],
    [32, '12'],
    [33, '13'],
    [36, '16']
  ])('API %i is Android %j', (api, version) => {
    expect(androidRelease(api)).toBe(version)
  })
})

it.each([undefined, 'windows', { os: 'ios' }])('answers none for the platform %j', async (os) => {
  expect(await listMobileDevicesHandler(os)).toEqual([])
})

describe('matchDevice', () => {
  const named = (id: string, name: string, version: string): MobileDevice => ({
    os: 'android',
    id,
    name,
    version
  })
  const devices = [
    named('Raider_C', 'Raider C', '15'),
    named('Old', 'Old', ''),
    named('U1', 'X', '26.0')
  ]
  const id = (deviceName: string, platformVersion: string): string | undefined =>
    matchDevice(devices, { deviceName, platformVersion })?.id

  it('maps the name shown, or the id, back to the device to start', () => {
    expect(id('Raider C', '15')).toBe('Raider_C')
    expect(id('Raider_C', '15.0')).toBe('Raider_C')
    expect(id('X', '26')).toBe('U1')
  })

  it('takes a version it cannot compare, but no other version', () => {
    expect(id('Old', '12')).toBe('Old')
    expect(id('X', '')).toBe('U1')
    expect(id('X', '18.2')).toBeUndefined()
    expect(id('; rm -rf /', '26')).toBeUndefined()
  })
})
