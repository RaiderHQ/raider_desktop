// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  otherAndroids,
  otherAndroidsConnected,
  namesOtherDevice,
  readNamedDevice
} from '../../../src/main/handlers/mobile/exactDevice'
import { findAndroidSdk } from '../../../src/main/handlers/mobile/tools'
import type { MobileDevice, MobileOs } from '@shared/types/mobile'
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

describe('a file that names another device than the chosen one', () => {
  const chosen = { os: 'android', id: 'Raider_C', name: 'Raider C', version: '15' } as const
  const pixel = { os: 'android', id: 'Pixel_9', name: 'Pixel 9', version: '15' } as const
  const other = (line: string, os: MobileOs = 'android', list: MobileDevice[] = []): boolean =>
    namesOtherDevice(file(line), os, chosen, [chosen, pixel, ...list])

  it('is told by the name of an emulator or the id of a phone', () => {
    expect(other('  avd: Pixel_9')).toBe(true)
    expect(other('  avd: Raider_C')).toBe(false)
    expect(other('  udid: R58M123ABC')).toBe(true)
    // Appium goes by the emulator's name when there are both
    expect(other('  avd: Raider_C\n  udid: R58M123ABC')).toBe(false)
    expect(other('  udid: Pixel_9', 'ios')).toBe(true)
    expect(other('  udid: Raider_C', 'ios')).toBe(false)
  })

  it('is not one that names no single device', () => {
    expect(other('  noReset: true')).toBe(false)
    expect(other('  udid:')).toBe(false)
    expect(other('  udid: auto', 'ios')).toBe(false)
  })

  it('is not claimed where it cannot be known', () => {
    // The chosen emulator can have this id once it runs
    expect(other('  udid: emulator-5554')).toBe(false)
    // The chosen one isn't on this computer, so it can be the real phone with that id
    expect(namesOtherDevice(file('  udid: R58M'), 'android', null, [pixel])).toBe(false)
    // The app shows and saves these two as the same one
    expect(other('  udid: twin', 'ios', [{ ...chosen, id: 'twin' }])).toBe(false)
  })
})

describe('another Android device', () => {
  const list = (...devices: string[]): string =>
    ['* daemon started successfully', 'List of devices attached', ...devices, '', ''].join('\n')

  it('is any but the chosen one', () => {
    const others = (...devices: string[]): string[] =>
      otherAndroids(list(...devices), 'emulator-5554')
    expect(others('emulator-5554\tdevice')).toEqual([])
    expect(others('emulator-5556\toffline')).toEqual([])
    expect(others('emulator-5556\tdevice')).toEqual(['emulator-5556'])
    expect(others('R58M\tdevice', 'emulator-5554\tdevice')).toEqual(['R58M'])
    // The phone can still be told to trust this computer while the tests run
    expect(others('R58M\tunauthorized')).toEqual(['R58M'])
    expect(others('192.168.1.5:5555\tdevice')).toEqual(['192.168.1.5:5555'])
  })

  it('is a real phone when it is not known which one was chosen', () => {
    expect(otherAndroids(list('emulator-5554\tdevice'), undefined)).toEqual([])
    expect(otherAndroids(list('R58M\tdevice', 'S1\tdevice'), undefined)).toEqual(['R58M', 'S1'])
    expect(otherAndroids('', undefined)).toEqual([])
  })

  it('is looked for without addressing any device', async () => {
    vi.mocked(findAndroidSdk).mockResolvedValue({ adb: '/sdk/adb' } as never)
    const run = vi.fn(async () => list('R58M\tdevice'))
    const { signal } = new AbortController()
    expect(await otherAndroidsConnected({ run } as unknown as DeviceTools, 'e', signal)).toEqual([
      'R58M'
    ])
    expect(run.mock.calls).toEqual([['/sdk/adb', ['devices'], expect.anything()]])
  })
})
