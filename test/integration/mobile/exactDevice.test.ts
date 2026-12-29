// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  hasOtherAndroid,
  otherAndroidConnected,
  readNamedDevice
} from '../../../src/main/handlers/mobile/exactDevice'
import { findAndroidSdk } from '../../../src/main/handlers/mobile/tools'
import type { DeviceTools } from '../../../src/main/handlers/mobile/tools'

vi.mock('../../../src/main/handlers/mobile/tools', () => ({ findAndroidSdk: vi.fn() }))

const file = (...lines: string[]): string =>
  ['platformName: x', 'appium:options:', '  deviceName: Raider C', ...lines, ''].join('\n')

describe('what the settings file names', () => {
  it('knows an id, an emulator by name, and neither', () => {
    expect(readNamedDevice(file(), 'android')).toBe('none')
    expect(readNamedDevice(file('  udid: R58M123ABC'), 'android')).toBe('exact')
    expect(readNamedDevice(file('  udid: 1234567890'), 'android')).toBe('exact')
    expect(readNamedDevice(file('  appium:udid: R58M123ABC'), 'android')).toBe('exact')
    expect(readNamedDevice(file('appium:udid: R58M123ABC'), 'android')).toBe('exact')
    expect(readNamedDevice(file('  avd: Raider_C'), 'android')).toBe('exact')
    // Appium's iPhone driver knows no avd
    expect(readNamedDevice(file('  avd: Raider_C'), 'ios')).toBe('none')
  })

  it('tells an id without a value, which keeps a default from being used', () => {
    expect(readNamedDevice(file('  udid:'), 'android')).toBe('blank')
    expect(readNamedDevice(file("  udid: ' '"), 'android')).toBe('blank')
  })

  it('knows the word for any iPhone, however it is written', () => {
    expect(readNamedDevice(file('  udid: auto'), 'ios')).toBe('anyPhone')
    expect(readNamedDevice(file('  udid: Auto'), 'ios')).toBe('anyPhone')
    expect(readNamedDevice(file('  udid: 00008110-000A'), 'ios')).toBe('exact')
    expect(readNamedDevice(file('  udid: auto'), 'android')).toBe('exact')
  })

  it('reads the part of the system that is tested on', () => {
    const both = [
      'ios:',
      '  appium:options:',
      '    udid: auto',
      'android:',
      '  appium:options:',
      '    deviceName: a',
      ''
    ].join('\n')
    expect(readNamedDevice(both, 'ios')).toBe('anyPhone')
    expect(readNamedDevice(both, 'android')).toBe('none')
  })

  it('names nothing when the file cannot be read as settings', () => {
    for (const text of ['', 'a: [', '- 1', 'appium:options: 3']) {
      expect(readNamedDevice(text, 'android')).toBe('none')
    }
  })
})

describe('another Android device', () => {
  const list = (...devices: string[]): string =>
    ['* daemon started successfully', 'List of devices attached', ...devices, '', ''].join('\n')

  it('is any but the chosen one', () => {
    expect(hasOtherAndroid(list('emulator-5554\tdevice'), 'emulator-5554')).toBe(false)
    expect(hasOtherAndroid(list('emulator-5556\toffline'), 'emulator-5554')).toBe(false)
    expect(hasOtherAndroid(list('emulator-5556\tdevice'), 'emulator-5554')).toBe(true)
    expect(hasOtherAndroid(list('R58M\tdevice', 'emulator-5554\tdevice'), 'emulator-5554')).toBe(
      true
    )
    // The phone can still be told to trust this computer while the tests run
    expect(hasOtherAndroid(list('R58M\tunauthorized'), 'emulator-5554')).toBe(true)
    expect(hasOtherAndroid(list('192.168.1.5:5555\tdevice'), 'emulator-5554')).toBe(true)
  })

  it('is a real phone when it is not known which one was chosen', () => {
    expect(hasOtherAndroid(list('emulator-5554\tdevice'), undefined)).toBe(false)
    expect(hasOtherAndroid(list('R58M\tdevice'), undefined)).toBe(true)
    expect(hasOtherAndroid('', undefined)).toBe(false)
  })

  it('is looked for without addressing any device', async () => {
    vi.mocked(findAndroidSdk).mockResolvedValue({ adb: '/sdk/adb' } as never)
    const run = vi.fn(async () => list('R58M\tdevice'))
    const { signal } = new AbortController()
    expect(await otherAndroidConnected({ run } as unknown as DeviceTools, 'e', signal)).toBe(true)
    expect(run.mock.calls).toEqual([['/sdk/adb', ['devices'], expect.anything()]])
  })
})
