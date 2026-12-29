// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  passedOptions,
  recordingCapabilities
} from '../../../../src/main/handlers/mobile/recorder/capabilities'

const options = (lines: string): Record<string, unknown> =>
  passedOptions(`appium:options:\n${lines.replace(/^/gm, '  ')}`, 'top')

describe('passedOptions', () => {
  it('takes what changes how the app starts, and nothing else', () => {
    const known = {
      autoAcceptAlerts: true,
      autoDismissAlerts: true,
      autoGrantPermissions: true,
      noReset: false,
      fullReset: true,
      language: 'en',
      locale: 'en_US',
      orientation: 'LANDSCAPE',
      udid: '00008110-0012',
      bundleId: 'com.shop.app',
      appPackage: 'com.shop',
      appActivity: '.MainActivity',
      appWaitPackage: 'com.shop.login,com.shop',
      appWaitActivity: 'com.shop/.Outer$Splash,com.shop.*'
    }
    const others = {
      // Programs and files on this computer, other servers, more apps
      webDriverAgentUrl: 'http://example.com',
      wdaLocalPort: 8100,
      xcodeConfigFile: '/tmp/x',
      chromedriverExecutable: '/tmp/x',
      remoteAdbHost: 'example.com',
      otherApps: '/tmp/x.apk',
      prebuiltWDAPath: '/tmp/x',
      processArguments: '-x'
    }
    const yaml = Object.entries({ ...known, ...others }).map(([key, value]) => `${key}: ${value}`)
    expect(options(yaml.join('\n'))).toEqual(known)
  })

  it('takes plain values of the right type only', () => {
    expect(options("noReset: 'true'\nautoAcceptAlerts: 1\nlanguage: true\nudid: 5")).toEqual({})
    for (const value of ['a b', 'x; rm', '$(id)', '`id`', 'a"b', 'a\\nb', '', 'x'.repeat(201)]) {
      expect(options(`appActivity: ${JSON.stringify(value)}`)).toEqual({})
      expect(options(`appWaitActivity: ${JSON.stringify(value)}`)).toEqual({})
    }
    // Only what the app waits for can be several
    expect(options('appActivity: "*"\nappPackage: com.a,com.b')).toEqual({})
    expect(options(`appActivity: ${'x'.repeat(200)}`)).toHaveProperty('appActivity')
  })

  it("reads the chosen system's part, and nothing from a file it can't", () => {
    const both =
      'ios:\n  appium:options:\n    language: en\nandroid:\n  appium:options:\n    language: da\n'
    expect(passedOptions(both, 'ios')).toEqual({ language: 'en' })
    expect(passedOptions(both, 'android')).toEqual({ language: 'da' })
    for (const broken of ['a: [', '- 1', '', 'appium:options: 5']) {
      expect(passedOptions(broken, 'top')).toEqual({})
    }
  })
})

describe('recordingCapabilities', () => {
  const fields = { deviceName: 'A phone', platformVersion: '26.0', app: 'apps/shop.app' }
  const make = (passed: Record<string, unknown> = {}, more = {}): Record<string, unknown> =>
    recordingCapabilities(
      { os: 'ios', fields: { ...fields, ...more }, passed },
      '/project',
      '/home/me'
    )

  it('names the phone and the app as the project does', () => {
    expect(make({ noReset: true })).toMatchObject({
      platformName: 'iOS',
      'appium:automationName': 'XCUITest',
      'appium:deviceName': 'A phone',
      'appium:platformVersion': '26.0',
      'appium:app': '/project/apps/shop.app',
      'appium:noReset': true
    })
    expect(make({}, { app: '~/shop.app' })).toHaveProperty('appium:app', '/home/me/shop.app')
    expect(make({}, { app: '' })).not.toHaveProperty('appium:app')
  })

  it('means the very device that was started, not one the project names or that is connected', () => {
    const chosen = { os: 'ios', fields, passed: { udid: 'auto' }, udid: 'THE-SIMULATOR' } as const
    expect(recordingCapabilities(chosen, '/p', '/h')).toHaveProperty('appium:udid', 'THE-SIMULATOR')
  })

  it("never lets the project's values replace the app's own", () => {
    const own = make()
    const theirs = Object.fromEntries(
      Object.keys(own).map((name) => [name.replace('appium:', ''), 'theirs'])
    )
    expect(make(theirs)).toMatchObject(own)
  })
})
