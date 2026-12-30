// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  readProjectLines,
  readProjectRuby
} from '../../../../src/main/handlers/mobile/iphone/projectLines'

const UDID = '00008140-000A1B2C3D4E5F60'
const caps = (...lines: string[]): string =>
  ['platformName: iOS', 'appium:options:', '  automationName: XCUITest', "  app: 'a.app'"]
    .concat(lines.map((line) => `  ${line}`))
    .join('\n')
const read = (text: string, fresh = false): unknown =>
  readProjectLines(text, { udid: UDID, fresh, app: 'a.app', bundleId: 'dev.shop' })

describe('readProjectLines', () => {
  it('is fine with settings that say nothing about it, or the same', () => {
    expect(read(caps())).toEqual({ state: 'fine' })
    expect(read(caps('noReset: true', 'fullReset: false'))).toEqual({ state: 'fine' })
    expect(read(caps(`udid: ${UDID.toLowerCase()}`))).toEqual({ state: 'fine' })
  })

  it.each([
    'noReset: false',
    'noReset:',
    'noReset: "true"',
    'noReset: no',
    'appium:noReset: false',
    'fullReset: true',
    'fullReset: yes',
    'fullReset:',
    // Ruby reads these too
    ':noReset: false',
    `:"noReset": false`,
    `:'appium:noReset': false`,
    ':fullReset: true'
  ])('says that %s deletes', (line) => {
    expect(read(caps(line))).toEqual({ state: 'deletes' })
  })

  it('takes them when the user wants that, but not the opposite', () => {
    expect(read(caps('noReset: false', 'fullReset: true'), true)).toEqual({ state: 'fine' })
    expect(read(caps('noReset: true'), true)).toEqual({ state: 'line', line: 'noReset: true' })
  })

  it('finds it next to appium:options and in the part for iPhones only', () => {
    expect(read(`appium:noReset: false\n${caps()}`)).toEqual({ state: 'deletes' })
    const both = (ios: string, android: string): string =>
      ['ios', 'android']
        .map((os) => {
          const more = os === 'ios' ? ios : android
          const name = os === 'ios' ? 'iOS' : 'Android'
          return `${os}:\n  platformName: ${name}\n  appium:options:\n    app: a.app\n    ${more}`
        })
        .join('\n')
    expect(read(both('noReset: false', 'noReset: true'))).toEqual({ state: 'deletes' })
    expect(read(both('noReset: true', 'noReset: false'))).toEqual({ state: 'fine' })
  })

  it('names a line it cannot work with', () => {
    expect(read(caps('udid: auto'))).toEqual({ state: 'line', line: 'udid: auto' })
    expect(read(caps('udid:'), true)).toEqual({ state: 'line', line: 'udid:' })
    expect(read(caps('forceAppLaunch: false'))).toEqual({
      state: 'line',
      line: 'forceAppLaunch: false'
    })
    // Another app than the one that was looked at
    expect(read(caps('bundleId: dev.shop'))).toEqual({ state: 'fine' })
    expect(read(caps('bundleId: dev.other'), true)).toMatchObject({ state: 'line' })
    expect(read(`${caps()}\n  :app: b.app`)).toEqual({ state: 'line', line: 'app: b.app' })
    expect(read(caps(':udid: x'))).toEqual({ state: 'line', line: 'udid: x' })
    expect(read(caps('shouldTerminateApp: false'), true)).toEqual({ state: 'fine' })
    expect(read(caps('otherApps: ["b.app"]'), true)).toEqual({
      state: 'line',
      line: 'otherApps: …'
    })
  })

  it('does not guess when it cannot read them', () => {
    for (const text of ['', 'a: [', '- 1', `${caps()}\n---\nb: 1`])
      expect(read(text)).toEqual({ state: 'unreadable' })
  })
})

describe("the project's helpers", () => {
  let project: string
  const helper = (text: string): Promise<void> =>
    writeFile(join(project, 'helpers', 'driver_helper.rb'), text)
  beforeEach(async () => {
    project = await mkdtemp(join(tmpdir(), 'raider-lines-'))
    await mkdir(join(project, 'helpers'))
  })
  afterEach(() => rm(project, { recursive: true, force: true }))

  it('finds the ones that delete', async () => {
    expect((await readProjectRuby(project)).resets).toBe(false)
    for (const [text, deletes] of [
      ["options['noReset'] = false", true],
      ["options['appium:fullReset'] = true", true],
      ["options['noReset'] = keep?", true],
      ["options['noReset'] = true", false],
      ['{ no_reset: true }', false],
      ["  # options['noReset'] = false", false],
      ["driver.remove_app('dev.shop')", true],
      ["driver.execute_script('mobile: removeApp', {})", true]
    ] as const) {
      await helper(text)
      expect((await readProjectRuby(project)).resets, text).toBe(deletes)
    }
    // Wherever the project keeps it, but not in other people's code
    await helper('')
    for (const [folder, deletes] of [
      ['vendor', false],
      ['support/phone', true]
    ] as const) {
      await mkdir(join(project, folder), { recursive: true })
      await writeFile(join(project, folder, 'a.rb'), 'caps[:fullReset] = true')
      expect((await readProjectRuby(project)).resets, folder).toBe(deletes)
    }
  })

  it('finds an app and an iPhone that they choose themselves', async () => {
    const found = async (text: string): Promise<unknown[]> => {
      await helper(text)
      const { otherApp, iphoneIds } = await readProjectRuby(project)
      return [otherApp, iphoneIds]
    }
    const code = "options['bundleId'] = 'dev.other'"
    expect(await found(code)).toEqual([code, []])
    expect(await found(`caps['udid'] = '${UDID}'`)).toEqual(['', [UDID]])
    expect(await found(`udid: '${'a'.repeat(40)}'`)).toEqual(['', ['a'.repeat(40)]])
    // What a generated project has, and commands that only open an app
    const fine = "options['udid'] = udid\nx = info['bundleId']\nlaunch(bundleId: 'dev.other')"
    expect(await found(`${fine}\nCOMMIT = '${'a'.repeat(40)}'`)).toEqual(['', []])
  })

  it.each([
    "options.merge!('bundleId' => 'com.p')",
    "options.merge!(bundleId: 'com.p')",
    "options.merge!(\n  'x' => 1,\n  'bundleId' => 'com.p'\n)",
    "CAPS = { 'appium:bundleId': 'com.p' }",
    "options.store('bundleId', 'com.p')",
    "options['app'] = File.expand_path('build/Prod.app')",
    "options['app'] ||= other",
    "options['app'] = app_path('b.app')",
    "options.merge!('app' => ENV['X'])",
    "caps = { app: 'b.app' }",
    "options['otherApps'] = ['x.app']"
  ])('stops for another app: %s', async (text) => {
    await helper(text)
    expect((await readProjectRuby(project)).otherApp).not.toBe('')
  })

  it.each([
    "options['app'] = app_path(options['app'])",
    "caps['appium:options']['app'] = parse_app_path(caps['appium:options']['app'])",
    "driver.execute_script('mobile: launchApp', {\n  bundleId: 'com.p'\n})",
    "driver.execute_script 'mobile: terminateApp', bundleId: 'com.p'",
    "driver.activate_app(bundle_id: 'com.p')",
    "expect(info['bundleId'] == 'com.p').to be(true)",
    'x = ready ? app : other',
    "page = { app: 'Shop' }"
  ])('leaves alone: %s', async (text) => {
    await helper(text)
    expect((await readProjectRuby(project)).otherApp).toBe('')
  })

  it('tells an older iPhone from a commit where it can', async () => {
    const id = 'a'.repeat(40)
    await helper(`IPHONE_UDID = '${id}'\nDEVICE_ID = '${id}'\nCOMMIT = '${id}'`)
    expect(await readProjectRuby(project)).toMatchObject({ iphoneIds: [id, id], possibleIds: [id] })
  })

  it('knows whether a picture is only taken of the tested app', async () => {
    const pictures = async (): Promise<boolean> =>
      (await readProjectRuby(project)).picturesShowOtherApps
    expect(await pictures()).toBe(true)
    await helper("driver.execute_script('mobile: activeAppInfo')")
    expect(await pictures()).toBe(false)
  })
})
