// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileEvent } from '@shared/types/mobile'
import type { MobileAction, MobileActionResult, MobileScreen } from '@shared/types/mobileScreen'
import type { ElementTarget, Step } from '@shared/types/step'
import {
  DEMO,
  fixture,
  NotFound,
  png,
  startFakeAppium,
  type FakeAppium
} from '../../../helpers/fakeAppium'

interface MenuItem {
  label: string
  click?: () => void
  submenu?: MenuItem[]
}

const mocks = vi.hoisted(() => ({
  menu: [] as MenuItem[],
  running: false,
  ready: { ready: true } as object,
  cancelPrepare: vi.fn(),
  deviceRuns: vi.fn(),
  ownsAppium: false,
  warn: vi.fn(),
  send: vi.fn()
}))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: MenuItem[]): { popup: () => void } => {
      mocks.menu = items
      return { popup: (): void => {} }
    }
  }
}))
vi.mock('../../../../src/main/handlers/run/runner', () => ({
  isRunActive: (): boolean => mocks.running
}))
vi.mock('../../../../src/main/handlers/mobile/ensureReady', () => ({
  ensureReady: async (): Promise<object> => mocks.ready,
  cancelPrepare: mocks.cancelPrepare
}))
vi.mock('../../../../src/main/handlers/mobile/deviceRuns', () => ({
  deviceRuns: mocks.deviceRuns
}))
vi.mock('../../../../src/main/handlers/mobile/appiumServer', () => ({
  ownsAppium: (): boolean => mocks.ownsAppium
}))
vi.mock('../../../../src/main/utils/safeLog', () => ({ safeWarn: mocks.warn }))
vi.mock('../../../../src/main/handlers/appState', () => ({
  appState: {
    mainWindow: { isDestroyed: (): boolean => false, webContents: { send: mocks.send } },
    recorderSettings: { explicitWait: 0.3 }
  }
}))

import { isPhoneRecording } from '../../../../src/main/handlers/mobile/recorder/active'
import {
  actionFrom,
  actOnPhone,
  cancelPhoneReplay,
  finishPhoneAction,
  replayStepsOnPhone,
  setPhonePick,
  startPhoneRecording,
  stopPhoneOnQuit,
  stopPhoneRecording
} from '../../../../src/main/handlers/mobile/recorder/recorder'

import type { Phone } from '../../../../src/main/handlers/mobile/recorder/phone'
import { replayOnPhone } from '../../../../src/main/handlers/mobile/recorder/replay'

let fake: FakeAppium
let project: string

const sent = <T>(channel: string): T[] =>
  mocks.send.mock.calls.filter(([name]) => name === channel).map(([, value]) => value as T)
const screen = (): MobileScreen => {
  const screens = sent<MobileEvent>('mobile-event').filter((e) => e.type === 'screen')
  return (screens.at(-1) as { screen: MobileScreen }).screen
}
const steps = (): Step[] => sent<Step>('new-recorded-step')
const act = async (action: MobileAction): Promise<MobileActionResult> => {
  const { revision, ...result } = await actOnPhone(screen().revision, action)
  // The user can tell whether the picture is the newest one
  if (revision !== undefined && result.hint !== 'ended') expect(revision).toBe(screen().revision)
  return result
}
const tapAt = (x: number, y: number): Promise<MobileActionResult> => act({ kind: 'tap', x, y })

const open = async (os: 'ios' | 'android', first?: string): Promise<void> => {
  fake = await startFakeAppium(os, { first })
  vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(fake.port))
  await writeFile(
    join(project, 'config', 'capabilities.yml'),
    `platformName: ${os === 'ios' ? 'iOS' : 'Android'}\nappium:options:\n  deviceName: My phone\n  platformVersion: '26.0'\n  app: app.zip\n`
  )
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'phone-recorder-'))
  await mkdir(join(project, 'config'))
  Object.assign(mocks, { running: false, ready: { ready: true }, menu: [], ownsAppium: false })
  mocks.warn.mockClear()
  mocks.send.mockClear()
  mocks.cancelPrepare.mockClear()
  mocks.deviceRuns.mockReset().mockResolvedValue(true)
  process.defaultApp = true
})
afterEach(async () => {
  await stopPhoneRecording()
  await fake?.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
  await rm(project, { recursive: true, force: true })
})

describe('starting', () => {
  it('shows the screen, and ends the session when it stops', async () => {
    await open('ios')
    expect(await startPhoneRecording(project)).toEqual({ success: true, os: 'ios' })
    expect(screen()).toMatchObject({ revision: 1, os: 'ios', width: 402 })
    expect(isPhoneRecording()).toBe(true)
    await stopPhoneRecording()
    expect(fake.sessions).toBe(0)
    expect(isPhoneRecording()).toBe(false)
    expect(sent<MobileEvent>('mobile-event').at(-1)).toEqual({ type: 'screen', screen: null })
  })

  it('is refused during a run, for steps of the other kind, and without what it needs', async () => {
    await open('ios')
    mocks.running = true
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'running' })
    mocks.running = false
    const other = { success: false, error: 'otherPlatform' }
    expect(await startPhoneRecording(project, 'android')).toEqual(other)
    // A website's steps
    expect(await startPhoneRecording(project, null)).toEqual(other)
    mocks.ready = { ready: false, checks: [] }
    expect(await startPhoneRecording(project)).toEqual({ success: false, checks: [] })
    mocks.ready = { ready: false, error: 'deviceTimeout' }
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'deviceTimeout' })
    expect(fake.received).toEqual([])
    expect(isPhoneRecording()).toBe(false)
  })

  it('does not look for a phone for tests that run on BrowserStack', async () => {
    await open('ios')
    vi.stubEnv('TEST_ENV', 'browserstack')
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'noPhone' })
  })

  it('ends a session that opened after the user gave up', async () => {
    await open('ios')
    fake.delayMs = 150
    const started = startPhoneRecording(project)
    await vi.waitFor(() => expect(fake.sessions).toBe(1))
    await stopPhoneRecording()
    expect(await started).toEqual({ success: false, error: 'cancelled' })
    expect(mocks.cancelPrepare).toHaveBeenCalled()
    expect(fake.sessions).toBe(0)
    // Nothing is left of it for the next one
    fake.delayMs = 0
    expect(await startPhoneRecording(project)).toEqual({ success: true, os: 'ios' })
    expect(fake.sessions).toBe(1)
  })

  it('opens the app on the simulator that was started', async () => {
    await open('ios')
    mocks.ready = { ready: true, udid: 'THE-SIMULATOR' }
    await startPhoneRecording(project)
    expect(fake.received[0].body).toMatchObject({
      capabilities: { alwaysMatch: { 'appium:udid': 'THE-SIMULATOR' } }
    })
  })

  it('says when a project for both does not say which one', async () => {
    await open('ios')
    await writeFile(
      join(project, 'config', 'capabilities.yml'),
      'ios:\n  appium:options:\n    deviceName: A\nandroid:\n  appium:options:\n    deviceName: B\n'
    )
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'noPlatform' })
  })

  it('has one session at a time when the user stops it and records again', async () => {
    await open('ios')
    let opened = (): void => {}
    const wait = new Promise<void>((resolve) => (opened = resolve))
    fake.answer = async ({ path, method }): Promise<unknown> => {
      if (path === '/session' && method === 'POST') await wait
      return undefined
    }
    const first = startPhoneRecording(project)
    await vi.waitFor(() => expect(fake.received).toHaveLength(1))
    await stopPhoneRecording()
    const events = (): string[] => sent<MobileEvent>('mobile-event').map(({ type }) => type)
    // What the first one said about getting ready is over
    expect(events()).toEqual(['prepare', 'prepared'])
    const second = startPhoneRecording(project)
    await new Promise((resolve) => setTimeout(resolve, 50))
    // It waits: the phone isn't free yet
    expect(fake.received).toHaveLength(1)
    opened()
    expect(await first).toEqual({ success: false, error: 'cancelled' })
    expect(await second).toEqual({ success: true, os: 'ios' })
    expect(fake.mostSessions).toBe(1)
    expect(fake.sessions).toBe(1)
    // The late end of the first one doesn't take the second one's status away
    expect(events()).toEqual(['prepare', 'prepared', 'prepare', 'screen', 'prepared'])
  })

  it('waits for the end of the last session', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.answer = async ({ method }): Promise<unknown> => {
      if (method === 'DELETE') await new Promise((resolve) => setTimeout(resolve, 100))
      return undefined
    }
    void stopPhoneRecording()
    expect(await startPhoneRecording(project)).toMatchObject({ success: true })
    expect(fake.mostSessions).toBe(1)
  })

  it('is refused when a run started while the last session ended', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.answer = ({ method }): unknown => {
      if (method === 'DELETE') mocks.running = true
      return undefined
    }
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'running' })
    expect(isPhoneRecording()).toBe(false)
  })

  it('ends a session that is still opening before the app quits', async () => {
    await open('ios')
    fake.delayMs = 100
    const started = startPhoneRecording(project)
    await vi.waitFor(() => expect(fake.sessions).toBe(1))
    const done = vi.fn(() => expect(fake.sessions).toBe(0))
    expect(stopPhoneOnQuit(done)).toBe(true)
    await vi.waitFor(() => expect(done).toHaveBeenCalled())
    expect(done).toHaveReturned()
    await started
    expect(stopPhoneOnQuit(done)).toBe(false)
  })

  it("leaves that to this app's own Appium, which ends with it", async () => {
    await open('ios')
    mocks.ownsAppium = true
    fake.delayMs = 50
    const started = startPhoneRecording(project)
    await vi.waitFor(() => expect(fake.sessions).toBe(1))
    expect(stopPhoneOnQuit(vi.fn())).toBe(false)
    await stopPhoneRecording()
    await started
  })

  it('says so when the app does not open', async () => {
    await open('ios')
    await fake.close()
    expect(await startPhoneRecording(project)).toEqual({ success: false, error: 'sessionFailed' })
    expect(isPhoneRecording()).toBe(false)
  })

  it('ends the session before the app quits', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const done = vi.fn()
    expect(stopPhoneOnQuit(done)).toBe(true)
    await vi.waitFor(() => expect(done).toHaveBeenCalled())
    expect(fake.sessions).toBe(0)
    expect(stopPhoneOnQuit(done)).toBe(false)
  })
})

describe('recording a login', () => {
  it('makes one step of each field, keeps no password, and follows the app', async () => {
    await open('ios')
    await startPhoneRecording(project)
    expect(await tapAt(200, 280)).toEqual({ field: { name: 'Username input', secret: false } })
    expect(steps()).toEqual([])
    await act({ kind: 'type', text: DEMO.user })
    expect((await tapAt(200, 360)).field).toMatchObject({ secret: true })
    await act({ kind: 'type', text: DEMO.password })
    await tapAt(200, 440)
    const id = expect.any(String)
    const on = (value: string): object => ({
      strategy: 'xpath',
      value: expect.any(String),
      os: 'ios',
      locator: { by: 'accessibilityId', value }
    })
    expect(steps()).toMatchObject([
      { id, kind: 'type', element: on('username-input'), text: DEMO.user },
      { id, kind: 'type', element: on('password-input'), text: '', secret: true },
      { id, kind: 'click', element: on('login-button') }
    ])
    expect(screen().elements.length).toBeGreaterThan(5)
    expect(JSON.stringify(mocks.send.mock.calls)).not.toContain(DEMO.password)
    // Appium leaves it out of its log
    const typed = fake.received.filter(({ body }) => JSON.stringify(body).includes(DEMO.password))
    expect(typed.length).toBeGreaterThan(0)
    expect(typed.every(({ sensitive }) => sensitive)).toBe(true)
    // It got as far as the catalog
    await tapAt(100, 222)
    expect(steps().at(-1)).toMatchObject({ kind: 'click', element: on('product-item-1') })
  })

  it('makes a step of clearing a field, and of tapping it', async () => {
    await open('ios')
    await startPhoneRecording(project)
    await tapAt(200, 280)
    await act({ kind: 'clear' })
    // The new screen has no chosen field
    expect(await act({ kind: 'type', text: 'x' })).toEqual({ hint: 'changed' })
    await tapAt(200, 280)
    await act({ kind: 'tapField' })
    expect(steps()).toMatchObject([{ kind: 'type', text: '' }, { kind: 'click' }])
  })
})

describe('what does not reach the phone', () => {
  it('a click on a screen the user has not seen, or while something is going on', async () => {
    await open('ios')
    await startPhoneRecording(project)
    expect(await actOnPhone(0, { kind: 'tap', x: 200, y: 440 })).toEqual({ hint: 'changed' })
    const first = act({ kind: 'refresh' })
    expect(await tapAt(200, 440)).toEqual({})
    await first
    expect(steps()).toEqual([])
    expect(fake.received.some(({ path }) => path.endsWith('/click'))).toBe(false)
  })

  it('anything that is not an action', () => {
    expect(actionFrom(null)).toBeNull()
    expect(actionFrom({ kind: 'tap', x: '1', y: 2 })).toBeNull()
    expect(actionFrom({ kind: 'tap', x: NaN, y: 2 })).toBeNull()
    expect(actionFrom({ kind: 'type', text: 'a'.repeat(10_001) })).toBeNull()
    expect(actionFrom({ kind: 'execute', script: 'x' })).toBeNull()
    expect(actionFrom({ kind: 'back', using: 'xpath' })).toEqual({ kind: 'back' })
  })

  it('a click inside a web page in the app', async () => {
    await open('android', 'and-web')
    await startPhoneRecording(project)
    const page = fixture('and-web')
      .split('\n')
      .map((line) =>
        line.includes('No URLs visited yet')
          ? line.replaceAll('android.widget.TextView', 'android.webkit.WebView')
          : line
      )
    fake.show(page.join('\n'))
    await act({ kind: 'refresh' })
    expect(await tapAt(500, 490)).toEqual({ hint: 'webView' })
  })

  it('says when the session is over', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.sessions = 0
    expect(await tapAt(200, 440)).toEqual({ hint: 'ended' })
    expect(isPhoneRecording()).toBe(false)
    expect(await actOnPhone(1, { kind: 'refresh' })).toEqual({ hint: 'ended' })
  })

  describe('when the phone gives nothing any more', () => {
    const gone = (message = 'socket hang up'): void => {
      fake.answer = ({ method }): unknown => {
        if (method === 'DELETE') return undefined
        throw new NotFound('unknown error', message)
      }
    }
    const start = async (): Promise<void> => {
      await open('ios')
      mocks.ready = { ready: true, udid: 'SIM-1' }
      await startPhoneRecording(project)
    }

    it.each([{ kind: 'tap', x: 200, y: 440 } as const, { kind: 'refresh' } as const])(
      'says that it was closed ($kind)',
      async (action) => {
        await start()
        gone()
        mocks.deviceRuns.mockResolvedValue(false)
        expect(await act(action)).toEqual({ hint: 'ended' })
        expect(mocks.deviceRuns).toHaveBeenCalledWith('ios', 'SIM-1')
        expect(isPhoneRecording()).toBe(false)
        expect(sent<MobileEvent>('mobile-event').at(-1)).toEqual({ type: 'screen', screen: null })
      }
    )

    it.each([true, null])('goes on when it runs, or nobody knows (%s)', async (runs) => {
      await start()
      gone()
      mocks.deviceRuns.mockResolvedValue(runs)
      expect(await tapAt(200, 440)).toEqual({ hint: 'noAnswer' })
      expect(isPhoneRecording()).toBe(true)
      fake.answer = (): unknown => undefined
      expect(await act({ kind: 'refresh' })).toEqual({})
    })

    it("knows that Android's driver stopped for good", async () => {
      await start()
      gone('cannot be proxied because the instrumentation process is not running (crashed)')
      expect(await tapAt(200, 440)).toEqual({ hint: 'ended' })
      expect(mocks.deviceRuns).not.toHaveBeenCalled()
    })

    it('asks nobody while the screen can still be shown', async () => {
      await start()
      fake.answer = ({ path }): unknown => {
        if (path.endsWith('/click')) throw new NotFound('unknown error')
        return undefined
      }
      expect(await tapAt(200, 440)).toEqual({ hint: 'failed' })
      expect(mocks.deviceRuns).not.toHaveBeenCalled()
    })
  })
})

const keyboard = (name: string, type = 'XCUIElementTypeButton'): string =>
  fixture('ios-login-typed').replace(
    /<XCUIElementTypeButton name="Return"([^>]*)\/>/,
    `<${type} name="${name}"$1/>`
  )

describe("the phone's keyboard", () => {
  // The place of Return in the fixture
  const tapKey = async (xml: string): Promise<MobileActionResult> => {
    await open('ios')
    await startPhoneRecording(project)
    fake.show(xml)
    await act({ kind: 'refresh' })
    return tapAt(348, 776)
  }

  it.each(['Return', 'Search', 'Go', 'Done', 'Next', 'Send', 'Join'])(
    'can be sent off with %s',
    async (name) => {
      expect(await tapKey(keyboard(name))).toEqual({})
      expect(steps()).toMatchObject([{ kind: 'click' }])
    }
  )

  it.each([
    ['shift'],
    ['delete'],
    ['dictation'],
    ['Next keyboard'],
    ['Go', 'XCUIElementTypeKey'],
    ['g', 'XCUIElementTypeKey']
  ])('is not for typing: %s %s', async (name, type?: string) => {
    expect(await tapKey(keyboard(name, type))).toEqual({ hint: 'keyboard' })
    expect(steps()).toEqual([])
  })
})

describe("the phone's keyboard, when something else was meant", () => {
  const typed = fixture('ios-login-typed')
  // The bar with "Passwords", a letter, a gap at the edge, and Return
  const PLACES: [number, number][] = [
    [200, 550],
    [60, 600],
    [5, 660],
    [348, 776]
  ]
  const start = async (): Promise<void> => {
    await open('ios')
    await startPhoneRecording(project)
    fake.show(typed)
    await act({ kind: 'refresh' })
  }

  it.each(['repick', 'repickCheck', 'repickEnabled', 'assert'] as const)(
    'is never chosen (%s)',
    async (pick) => {
      await start()
      setPhonePick(pick)
      for (const [x, y] of PLACES) expect(await tapAt(x, y)).toEqual({ hint: 'keyboardPick' })
      expect(sent('recorder-picked')).toEqual([])
      expect(mocks.menu).toEqual([])
      // It goes on until something is
      await tapAt(200, 280)
      expect(sent('recorder-picked')).toHaveLength(1)
    }
  )

  it('is not tapped for its suggestions', async () => {
    await start()
    for (const [x, y] of PLACES.slice(0, 3)) {
      expect(await tapAt(x, y)).toEqual({ hint: 'keyboard' })
    }
    expect(steps()).toEqual([])
  })

  it('is said to be there when an iPhone leaves it out of the picture', async () => {
    await start()
    expect((await tapAt(200, 360)).field).toMatchObject({ secret: true })
    expect(await act({ kind: 'type', text: 'x' })).toEqual({ hint: 'keyboardHidden' })
    expect(await tapAt(200, 550)).toEqual({ hint: 'keyboardHidden' })
    // Its return key closes it
    expect(await tapAt(348, 776)).toEqual({})
    // Another field's keyboard is in the picture
    await tapAt(200, 280)
    expect(await act({ kind: 'type', text: 'x' })).toEqual({})
    expect(await tapAt(200, 550)).toEqual({ hint: 'keyboard' })
  })
})

describe('a screen that is hard to read', () => {
  it('keeps the recording, shows the picture, and says so', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const many = '<XCUIElementTypeOther/>'.repeat(20_001)
    fake.answer = ({ path }): unknown =>
      path === '/source' ? `<AppiumAUT>${many}</AppiumAUT>` : undefined
    // The tap itself was done, and stays a step
    expect(await tapAt(200, 440)).toEqual({ hint: 'unreadable' })
    expect(steps()).toHaveLength(1)
    expect(screen()).toMatchObject({ revision: 2, elements: [], width: 1206, height: 2622 })
    expect(await tapAt(0, 0)).toEqual({ hint: 'unreadable' })
    expect(isPhoneRecording()).toBe(true)
    fake.answer = (): unknown => undefined
    expect(await act({ kind: 'refresh' })).toEqual({})
    expect(screen().elements.length).toBeGreaterThan(5)
  })

  it("goes on when Appium can't read it either", async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.answer = ({ path }): unknown => {
      if (path === '/source') throw new NotFound('unknown error')
      return undefined
    }
    expect(await act({ kind: 'refresh' })).toEqual({ hint: 'unreadable' })
    expect(screen()).toMatchObject({ revision: 2, elements: [] })
    expect(isPhoneRecording()).toBe(true)
  })

  it('shows a picture of the same moment as what can be tapped', async () => {
    await open('ios')
    await startPhoneRecording(project)
    // An alert that Appium closes by itself, just when the picture is taken
    let alert = true
    fake.answer = ({ path }): unknown => {
      if (path === '/screenshot') alert = false
      return path === '/source' && alert ? fixture('ios-login-typed') : undefined
    }
    fake.show(fixture('ios-catalog'))
    await act({ kind: 'refresh' })
    await tapAt(100, 222)
    expect(steps()).toMatchObject([{ element: { locator: { value: 'product-item-1' } } }])
  })

  it('takes a new picture each time it looks again, and shows the last one', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const screens = [fixture('ios-login'), fixture('ios-login-typed'), fixture('ios-catalog')]
    let looked = 0
    let pictures = 0
    fake.answer = ({ path }): unknown => {
      if (path === '/source') return screens[Math.min(looked++, 2)]
      return path === '/screenshot' ? png(1206, 2622 + ++pictures) : undefined
    }
    await act({ kind: 'refresh' })
    expect(pictures).toBe(3)
    expect(screen().image).toContain(png(1206, 2625))
  })

  it('shows a screen that never stays the same after a few seconds', async () => {
    await open('ios')
    await startPhoneRecording(project)
    let now = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    let looked = 0
    fake.answer = ({ path }): unknown => {
      if (path !== '/source') return undefined
      now += 2000
      return fixture('ios-login').replace('<XCUIElementTypeApplication', `$& i="${++looked}"`)
    }
    try {
      expect(await act({ kind: 'refresh' })).toEqual({})
    } finally {
      clock.mockRestore()
    }
    expect(looked).toBe(3)
    expect(screen().elements.length).toBeGreaterThan(0)
  })

  it('takes no tap for the app itself', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.show(
      '<AppiumAUT><XCUIElementTypeApplication name="Shop" label="Shop" visible="true" x="0" y="0" width="402" height="874"><XCUIElementTypeWindow visible="true" x="0" y="0" width="402" height="874"/></XCUIElementTypeApplication></AppiumAUT>'
    )
    await act({ kind: 'refresh' })
    expect(await tapAt(200, 440)).toEqual({ hint: 'nothingHere' })
    expect(steps()).toEqual([])
  })

  it('waits until it stays the same', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const screens = [fixture('ios-login'), fixture('ios-login-typed'), fixture('ios-catalog')]
    fake.answer = ({ path }): unknown =>
      path === '/source' ? (screens.length > 1 ? screens.shift() : screens[0]) : undefined
    await act({ kind: 'refresh' })
    expect(screens).toHaveLength(1)
    fake.answer = (): unknown => undefined
    fake.show(fixture('ios-catalog'))
    await tapAt(100, 222)
    expect(steps()).toMatchObject([{ element: { locator: { value: 'product-item-1' } } }])
  })

  it('shows the screen again after something failed, without what Appium said', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.answer = ({ path }): unknown => {
      if (path.endsWith('/click')) throw new NotFound('unknown error', 'hunter2 is not clickable')
      return undefined
    }
    expect(await tapAt(200, 440)).toEqual({ hint: 'failed' })
    expect(steps()).toEqual([])
    expect(screen().revision).toBe(2)
    expect(mocks.warn).toHaveBeenCalledWith(expect.any(String), 'tap', 'unknown error')
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('hunter2')
  })
})

describe('a tap where nothing takes one', () => {
  // An element is tapped in its middle, where a big one often has a button
  it.each([
    ['ios', 'ios-login', 'below the form', 200, 740],
    ['ios', 'ios-login', 'beside the credentials', 30, 512],
    ['ios', 'ios-login', 'below the tabs', 100, 865],
    ['android', 'and-login', 'below the form', 20, 2000],
    ['android', 'and-login', 'beside the credentials', 80, 1360],
    ['android', 'and-login', 'below the tabs', 300, 2380],
    ['android', 'and-detail-landscape', 'beside the quantity', 300, 400]
  ] as const)(
    'does nothing on the phone and makes no step (%s, %s, %s)',
    async (os, first, _where, x, y) => {
      await open(os, first)
      await startPhoneRecording(project)
      fake.received.length = 0
      expect(await tapAt(x, y)).toEqual({ hint: 'nothingHere' })
      expect(fake.received).toEqual([])
      expect(steps()).toEqual([])
      // Picking taps nothing, and gives the element as before
      setPhonePick('repick')
      expect(await tapAt(x, y)).toEqual({})
      expect(sent('recorder-picked')).toMatchObject([{ element: { os } }])
    }
  )

  it('is one for what is right beside it', async () => {
    await open('android', 'and-detail-landscape')
    await startPhoneRecording(project)
    await tapAt(1344, 420)
    expect(steps()).toMatchObject([{ element: { locator: { value: 'plus-button' } } }])
  })
})

describe('a card with a button in its middle', () => {
  const part = (type: string, attributes: string, bounds: string, inside = ''): string =>
    `<a.${type} class="a.${type}" ${attributes} bounds="${bounds}">${inside}</a.${type}>`
  const card = `<hierarchy width="1080" height="2400">${part(
    'Card',
    'clickable="true" resource-id="card"',
    '[0,0][1000,1000]',
    part('Text', 'text="Backpack"', '[50,50][400,150]') +
      part('Text', 'text="Behind the button"', '[100,450][900,550]') +
      part('Button', 'clickable="true" content-desc="Add"', '[400,400][600,600]')
  )}</hierarchy>`
  const showCard = async (): Promise<void> => {
    await open('android')
    await startPhoneRecording(project)
    fake.show(card)
    await act({ kind: 'refresh' })
    fake.received.length = 0
  }

  it('is tapped on the text that was clicked', async () => {
    await showCard()
    expect(await tapAt(100, 100)).toEqual({})
    expect(steps()).toMatchObject([
      { kind: 'click', element: { locator: { by: 'mobileText', text: 'Backpack' } } }
    ])
  })

  it.each([
    ['on nothing else', 100, 900],
    ['on a text whose own middle is behind the button', 150, 500]
  ])('says what is in the way for a click %s', async (_where, x, y) => {
    await showCard()
    expect(await tapAt(x, y)).toEqual({ hint: 'buttonInMiddle' })
    expect(fake.received).toEqual([])
    expect(steps()).toEqual([])
  })

  it('is still pressed on its button', async () => {
    await showCard()
    await tapAt(500, 500)
    expect(steps()).toMatchObject([{ element: { locator: { value: 'Add' } } }])
  })
})

describe('a phone that is turned', () => {
  const view = (attributes: string, bounds: string, inside = ''): string =>
    `<android.view.View class="android.view.View" ${attributes} bounds="${bounds}">${inside}</android.view.View>`
  // Sizes from a real phone of 1080 x 2400: once it was turned, the tree's own size leaves out
  // the bars at the edges, while the elements' places are still the screen's pixels
  const androidOnItsSide = `<hierarchy rotation="1" width="2268" height="1017">${view(
    'clickable="true" scrollable="true" resource-id="product"',
    '[0,0][2400,1080]',
    view('clickable="true" content-desc="minus"', '[1003,368][1107,472]') +
      view('clickable="true" content-desc="plus"', '[1292,368][1396,472]') +
      view('clickable="true" content-desc="add"', '[52,533][2348,683]') +
      view('clickable="true" content-desc="menu"', '[2060,890][2400,1000]')
  )}</hierarchy>`
  const androidTurnedBack = `<hierarchy rotation="0" width="1080" height="2205">${view(
    'clickable="true" resource-id="product"',
    '[0,0][1080,2400]',
    view('clickable="true" content-desc="menu"', '[864,2200][1080,2337]')
  )}</hierarchy>`
  const iosOnItsSide =
    '<AppiumAUT><XCUIElementTypeApplication name="Shop" visible="true" x="0" y="0" width="874" height="402">' +
    '<XCUIElementTypeButton name="plus" label="+" visible="true" accessible="true" x="480" y="130" width="38" height="38"/>' +
    '</XCUIElementTypeApplication></AppiumAUT>'

  let shot = ''
  const show = async (xml: string, width: number, height: number): Promise<MobileActionResult> => {
    shot = png(width, height)
    fake.answer = ({ path }): unknown => (path === '/screenshot' ? shot : undefined)
    fake.show(xml)
    return act({ kind: 'refresh' })
  }
  /** Where a click is on the picture, as a part of it: all that the window knows */
  const clickAt = (across: number, down: number): Promise<MobileActionResult> =>
    tapAt(across * screen().width, down * screen().height)
  const tapped = (): unknown => steps().map((step) => 'element' in step && step.element?.locator)
  const id = (value: string): object => ({ by: 'accessibilityId', value })

  it('takes a click on Android for what the picture shows there, and after turning back', async () => {
    await open('android')
    await startPhoneRecording(project)
    await show(androidOnItsSide, 2400, 1080)
    expect(screen()).toMatchObject({ width: 2400, height: 1080 })
    await clickAt(0.56, 0.389)
    await clickAt(0.99, 0.91)
    expect(tapped()).toEqual([id('plus'), id('menu')])
    await show(androidTurnedBack, 1080, 2400)
    expect(screen()).toMatchObject({ width: 1080, height: 2400 })
    await clickAt(0.9, 0.97)
    expect(tapped()).toEqual([id('plus'), id('menu'), id('menu')])
  })

  it("takes a click on an iPhone in points, whatever its picture's size", async () => {
    await open('ios')
    await startPhoneRecording(project)
    await show(iosOnItsSide, 2622, 1206)
    expect(screen()).toMatchObject({ width: 874, height: 402 })
    await clickAt(0.57, 0.37)
    expect(tapped()).toEqual([id('plus')])
  })

  it.each([
    ['android', androidOnItsSide, 1080, 2400],
    ['android', androidTurnedBack, 2400, 1080],
    ['ios', iosOnItsSide, 1206, 2622]
  ] as const)(
    'takes no click and no swipe on a picture from before it was turned (%s, %#)',
    async (os, xml, width, height) => {
      await open(os)
      await startPhoneRecording(project)
      expect(await show(xml, width, height)).toEqual({ hint: 'unreadable' })
      expect(screen()).toMatchObject({ width, height, elements: [] })
      fake.received.length = 0
      expect(await clickAt(0.57, 0.37)).toEqual({ hint: 'unreadable' })
      const [fromX, toX] = [width / 2, width / 2]
      const drag = { kind: 'swipe', fromX, toX, fromY: height * 0.7, toY: height * 0.3 } as const
      expect(await act(drag)).toEqual({ hint: 'unreadable' })
      expect(fake.received).toEqual([])
      expect(steps()).toEqual([])
      expect(await show(xml, height, width)).toEqual({})
      expect(screen().elements.length).toBeGreaterThan(0)
    }
  )

  it('knows nothing from a screen that is nearly square, as on an unfolded phone', async () => {
    await open('android')
    await startPhoneRecording(project)
    const square = androidOnItsSide.replace(
      'width="2268" height="1017"',
      'width="2076" height="2025"'
    )
    expect(await show(square, 2076, 2152)).toEqual({})
    expect(screen().elements.length).toBeGreaterThan(0)
  })

  it('looks at the upper half of the whole screen when a keyboard stays open', async () => {
    await open('android')
    await startPhoneRecording(project)
    // Ends above the middle of 2400 pixels, but below the middle of 2205
    const list = `<hierarchy width="1080" height="2205">${view('scrollable="true" resource-id="list"', '[0,0][1080,1150]')}</hierarchy>`
    await show(list, 1080, 2400)
    fake.answer = ({ path, body }): unknown => {
      if (body.script === 'mobile: hideKeyboard') throw new Error('It cannot be hidden')
      return path === '/screenshot' ? shot : undefined
    }
    expect(await act({ kind: 'swipe', fromX: 500, toX: 500, fromY: 900, toY: 300 })).toEqual({})
    expect(steps()).toMatchObject([{ kind: 'swipe' }])
  })
})

describe('stopping while the phone works', () => {
  it('gets the step it is just doing', async () => {
    await open('ios')
    await startPhoneRecording(project)
    expect(await finishPhoneAction()).toEqual([])
    let clicked = (): void => {}
    const click = new Promise<void>((resolve) => (clicked = resolve))
    fake.answer = async ({ path }): Promise<unknown> => {
      if (path.endsWith('/click')) await click
      return undefined
    }
    const tap = tapAt(200, 440)
    await vi.waitFor(() => expect(fake.received.at(-1)?.path).toMatch(/click$/))
    const finished = finishPhoneAction()
    clicked()
    const [event] = await finished
    expect(event).toEqual({ type: 'step', step: steps()[0] })
    await tap
    // Also when it was done by then
    expect(await finishPhoneAction()).toEqual([event])
    // Nothing comes of an action that records nothing
    await act({ kind: 'refresh' })
    expect(await finishPhoneAction()).toEqual([])
  })
})

describe('on Android', () => {
  const swipeAt = (y: number, toX = 500, toY = y - 300): Promise<MobileActionResult> =>
    act({ kind: 'swipe', fromX: 500, fromY: y, toX, toY })

  const view = (attributes: string, bounds: string, inside = ''): string =>
    `<android.view.View class="android.view.View" ${attributes} bounds="${bounds}">${inside}</android.view.View>`
  const lists = (rows: string, first = '', second = 'resource-id="second"'): string =>
    `<hierarchy width="1000" height="2000">${view(
      '',
      '[0,0][1000,2000]',
      view(`scrollable="true" ${first}`, '[0,0][1000,900]') +
        view(`scrollable="true" ${second}`, '[0,1000][1000,2000]', rows)
    )}</hierarchy>`
  const row = view('resource-id="row-40" clickable="true"', '[0,1500][1000,1600]')

  const openLists = async (first?: string, second?: string): Promise<void> => {
    await open('android')
    await startPhoneRecording(project)
    fake.show(lists('', first, second))
    await act({ kind: 'refresh' })
  }
  const showRow = async (first?: string, second?: string): Promise<void> => {
    fake.show(lists(row, first, second))
    await act({ kind: 'refresh' })
    await tapAt(500, 1550)
  }
  const scrolled = (): object[] =>
    sent<MobileEvent>('mobile-event').filter(({ type }) => type === 'scrolledTo')

  it('scrolls the list that was swiped to a row that was not there yet', async () => {
    await openLists()
    await swipeAt(1700)
    await showRow()
    expect(scrolled()).toMatchObject([
      {
        step: {
          element: { locator: { by: 'resourceId', value: 'row-40' } },
          container: { locator: { by: 'resourceId', value: 'second' } }
        }
      }
    ])
    // And does it like that itself
    const { step } = scrolled()[0] as { step: Step }
    fake.received.length = 0
    expect(await replayStepsOnPhone([step])).toMatchObject({ success: true })
    expect(fake.received.find(({ path }) => path === '/execute/sync')?.body).toEqual({
      script: 'mobile: scroll',
      args: [
        {
          elementId: expect.stringMatching(/^element-/),
          strategy: '-android uiautomator',
          selector: 'new UiSelector().resourceId("row-40")'
        }
      ]
    })
    // Not in some other list when that one isn't there
    fake.show(fixture('and-login'))
    expect(await replayStepsOnPhone([step])).toMatchObject({ success: false })
  })

  it('keeps the swipes of two lists', async () => {
    await openLists('resource-id="first"')
    await swipeAt(800)
    await swipeAt(1700)
    await showRow('resource-id="first"')
    expect(scrolled()).toEqual([])
  })

  it('names no list that has no name: the first one is what Android takes', async () => {
    await openLists('', '')
    await swipeAt(1700)
    await showRow('', '')
    expect(scrolled()).toEqual([])
    await stopPhoneRecording()
    await startPhoneRecording(project)
    const only = (rows: string): string => lists(rows, '', '').replace('scrollable="true"', '')
    fake.show(only(''))
    await act({ kind: 'refresh' })
    await swipeAt(1700)
    fake.show(only(row))
    await act({ kind: 'refresh' })
    await tapAt(500, 1550)
    expect(scrolled()).toHaveLength(1)
    expect(scrolled()[0]).not.toHaveProperty('step.container')
  })

  it('has nothing to swipe where nothing scrolls, and does not leave the app', async () => {
    await open('android', 'and-alert')
    await startPhoneRecording(project)
    expect(await swipeAt(1300)).toEqual({ hint: 'notScrollable' })
    expect(steps()).toEqual([])
    expect(fake.received.some(({ path }) => path === '/execute/sync')).toBe(false)
  })

  it('closes an open keyboard first, which a swipe would type on, and so does the test', async () => {
    let isOpen = true
    const done: unknown[] = []
    const keyboard = ({ body }: { body: Record<string, unknown> }): unknown => {
      if (typeof body.script !== 'string') return undefined
      done.push(body.script)
      if (body.script !== 'mobile: hideKeyboard') return undefined
      const was = isOpen
      isOpen = false
      return was
    }
    await openLists()
    fake.answer = keyboard
    await swipeAt(1700)
    await swipeAt(1700)
    expect(done).toEqual([
      'mobile: hideKeyboard',
      'mobile: swipeGesture',
      'mobile: hideKeyboard',
      'mobile: swipeGesture'
    ])
    const [first, second] = steps()
    expect(first).toMatchObject({ kind: 'swipe', closesKeyboard: true })
    expect(second).not.toHaveProperty('closesKeyboard')
    await showRow()
    const { step } = scrolled()[0] as { step: Step }
    expect(step).toMatchObject({ kind: 'scrollTo', closesKeyboard: true })
    done.length = 0
    expect(await replayStepsOnPhone([first, second, step])).toMatchObject({ success: true })
    expect(done).toEqual([
      'mobile: hideKeyboard',
      'mobile: swipeGesture',
      'mobile: swipeGesture',
      'mobile: hideKeyboard',
      'mobile: scroll'
    ])
  })

  describe('with a keyboard open', () => {
    /** What the phone does for each script; without an entry, what the fake does */
    const answers = (scripts: Record<string, () => unknown>): string[] => {
      const done: string[] = []
      fake.answer = ({ body }): unknown => {
        if (typeof body.script !== 'string') return undefined
        done.push(body.script)
        return scripts[body.script]?.()
      }
      return done
    }

    it('remembers that it closed one when the swipe then failed', async () => {
      await openLists()
      let closed = false
      let failed = false
      answers({
        'mobile: hideKeyboard': () => !closed && (closed = true),
        'mobile: swipeGesture': () => {
          if (failed) return null
          failed = true
          throw new NotFound('unknown error')
        }
      })
      expect(await swipeAt(1700)).toEqual({ hint: 'failed' })
      expect(steps()).toEqual([])
      await swipeAt(1700)
      await swipeAt(1700)
      const [first, second] = steps()
      expect(first).toMatchObject({ kind: 'swipe', closesKeyboard: true })
      expect(second).not.toHaveProperty('closesKeyboard')
    })

    it('looks for the list where it is once the keyboard is closed', async () => {
      await openLists()
      fake.show(lists('').replace('[0,1000][1000,2000]', '[0,1000][1000,1300]'))
      await act({ kind: 'refresh' })
      answers({
        'mobile: hideKeyboard': () => {
          fake.show(lists(''))
          return true
        }
      })
      expect(await swipeAt(1200)).toEqual({})
      expect(steps()).toMatchObject([{ kind: 'swipe', element: { locator: { value: 'second' } } }])
    })

    it('swipes only above one that cannot be closed, and says why not elsewhere', async () => {
      await openLists('resource-id="first"')
      const done = answers({
        'mobile: hideKeyboard': () => {
          throw new Error('The software keyboard cannot be hidden')
        }
      })
      expect(await swipeAt(1700)).toEqual({ hint: 'keyboardOpen' })
      expect(done).toEqual(['mobile: hideKeyboard'])
      expect(await swipeAt(800)).toEqual({})
      expect(steps()).toHaveLength(1)
      expect(steps()[0]).not.toHaveProperty('closesKeyboard')
      // Running the steps again stops rather than types
      const step = { ...steps()[0], closesKeyboard: true }
      done.length = 0
      expect(await replayStepsOnPhone([step])).toMatchObject({
        success: false,
        error: expect.stringContaining("couldn't close the phone's keyboard")
      })
      expect(done).toEqual(['mobile: hideKeyboard'])
    })
  })

  it('swipes sideways, in the direction the finger went', async () => {
    await openLists()
    await swipeAt(1700, 100, 1690)
    await swipeAt(1700, 900, 1710)
    await swipeAt(1200, 510, 1900)
    expect(steps().map((step) => 'direction' in step && step.direction)).toEqual([
      'left',
      'right',
      'down'
    ])
    const told = fake.received.filter(({ body }) => body.script === 'mobile: swipeGesture')
    expect(told.map(({ body }) => body)).toMatchObject(
      ['left', 'right', 'down'].map((direction) => ({
        script: 'mobile: swipeGesture',
        args: [{ direction, elementId: expect.any(String) }]
      }))
    )
  })

  it('does not swipe a web page in the app', async () => {
    await openLists('', 'resource-id="second"')
    fake.show(lists('').replaceAll('android.view.View', 'android.webkit.WebView'))
    await act({ kind: 'refresh' })
    expect(await swipeAt(1700)).toEqual({ hint: 'webView' })
    expect(steps()).toEqual([])
  })

  describe('going back after a message', () => {
    const onMessage = async (
      after: string,
      change = (xml: string): string => xml
    ): Promise<void> => {
      await open('android', 'and-alert')
      await startPhoneRecording(project)
      fake.show(change(fixture('and-alert')))
      await act({ kind: 'refresh' })
      fake.answer = ({ path }): unknown => {
        if (!path.endsWith('/click')) return undefined
        fake.show(fixture(after))
        return null
      }
      expect(await tapAt(900, 1370)).toEqual({})
    }
    const button = { locator: { by: 'resourceId', value: 'android:id/button1' } }

    it('waits until the message is gone, which a test would be too fast for', async () => {
      await onMessage('and-detail')
      await act({ kind: 'back' })
      expect(steps()).toMatchObject([
        { kind: 'click', element: button },
        { kind: 'wait', until: 'hidden', element: button },
        { kind: 'back' }
      ])
      // Said with the action, so stopping right then keeps both
      expect(await finishPhoneAction()).toHaveLength(2)
      fake.show(fixture('and-detail'))
      expect(await replayStepsOnPhone(steps().slice(1))).toMatchObject({ success: true })
    })

    describe('when the recording goes on after it', () => {
      const ok = {
        id: 'ok',
        kind: 'click',
        element: { ...button, strategy: 'xpath', value: '', os: 'android' }
      }
      const check = { id: 'check', kind: 'assert', check: 'displayed' }
      const goOnAfter = async (screenBefore: string, replayed: object[]): Promise<Step[]> => {
        await open('android', screenBefore)
        await startPhoneRecording(project)
        fake.answer = ({ path }): unknown => {
          if (!path.endsWith('/click')) return undefined
          fake.show(fixture('and-detail'))
          return null
        }
        expect(await replayStepsOnPhone(replayed)).toMatchObject({ success: true })
        await act({ kind: 'back' })
        return steps()
      }
      const waits = [{ kind: 'wait', until: 'hidden', element: button }, { kind: 'back' }]

      it('waits as well', async () => {
        expect(await goOnAfter('and-alert', [ok])).toMatchObject(waits)
      })

      it('still taps when there was no picture to look at', async () => {
        await open('android', 'and-alert')
        await startPhoneRecording(project)
        let pictures = 0
        fake.answer = ({ path }): unknown => {
          if (path === '/screenshot' && pictures++ === 0) throw new Error('No picture')
          return undefined
        }
        expect(await replayStepsOnPhone([ok])).toMatchObject({ success: true })
        expect(fake.received.filter(({ path }) => path.endsWith('/click'))).toHaveLength(1)
      })

      it('taps a button that goes away soon, on a screen that always moves', async () => {
        await open('android', 'and-alert')
        await startPhoneRecording(project)
        const sources = (): number => fake.received.filter(({ path }) => path === '/source').length
        const before = sources()
        let atTap = 0
        fake.answer = ({ path }): unknown => {
          if (path.endsWith('/click')) {
            atTap = sources()
            fake.show(fixture('and-detail'))
            return null
          }
          if (path !== '/source' || atTap) return undefined
          // Another screen each time, and the button is gone after the third
          const read = sources() - before
          fake.show(
            read > 3
              ? fixture('and-detail')
              : fixture('and-alert').replace('text="OK"', `text="OK ${read}"`)
          )
          return undefined
        }
        expect(await replayStepsOnPhone([ok])).toMatchObject({ success: true })
        expect(atTap - before).toBe(1)
        await act({ kind: 'back' })
        expect(steps()).toMatchObject(waits)
      })

      it('waits also when a check came after the message', async () => {
        const locator = { by: 'resourceId', value: 'add-to-cart-button' }
        const there = { ...check, element: { ...ok.element, locator } }
        expect(await goOnAfter('and-alert', [ok, there])).toMatchObject(waits)
      })

      it('does not wait again, or after a tap that was on no message', async () => {
        const gone = { id: 'gone', kind: 'wait', until: 'hidden', element: ok.element }
        expect((await goOnAfter('and-alert', [ok, gone])).map(({ kind }) => kind)).toEqual(['back'])
        mocks.send.mockClear()
        await stopPhoneRecording()
        await fake.close()
        const locator = { by: 'resourceId', value: 'product-item-1' }
        const product = { ...ok, element: { ...ok.element, locator } }
        expect((await goOnAfter('and-catalog', [product])).map(({ kind }) => kind)).toEqual([
          'back'
        ])
      })
    })

    it('does not wait after another step', async () => {
      await onMessage('and-detail')
      const { rect } = screen().elements.find(({ tappable, visible }) => tappable && visible)!
      await tapAt(rect.x + 5, rect.y + 5)
      await act({ kind: 'back' })
      expect(steps().map(({ kind }) => kind)).toEqual(['click', 'click', 'back'])
    })

    it('does not say that it is gone when the screen could not be read', async () => {
      await onMessage('and-alert')
      const { answer } = fake
      fake.answer = (request): unknown => {
        if (request.path === '/source') throw new Error('Too much on it')
        return answer(request)
      }
      expect(await act({ kind: 'refresh' })).toEqual({ hint: 'unreadable' })
      await act({ kind: 'back' })
      expect(steps().map(({ kind }) => kind)).toEqual(['click', 'back'])
    })

    it('does not wait for one that is still there', async () => {
      await onMessage('and-alert')
      await act({ kind: 'back' })
      await act({ kind: 'back' })
      expect(steps().map(({ kind }) => kind)).toEqual(['click', 'back', 'back'])
    })

    it('does not wait for one that is known by its place only', async () => {
      await onMessage('and-detail', (xml) =>
        xml.replace('android:id/button1', '').replace(/"OK"/g, '""')
      )
      await act({ kind: 'back' })
      expect(steps()).toMatchObject([
        { kind: 'click', element: { locator: { by: 'xpath' } } },
        { kind: 'back' }
      ])
    })

    it('does not wait for a button of the app itself', async () => {
      await open('android', 'and-detail')
      await startPhoneRecording(project)
      const { rect } = screen().elements.find(({ tappable, visible }) => tappable && visible)!
      await tapAt(rect.x + 5, rect.y + 5)
      fake.show(fixture('and-catalog'))
      await act({ kind: 'refresh' })
      await act({ kind: 'back' })
      expect(steps().map(({ kind }) => kind)).toEqual(['click', 'back'])
    })
  })

  it('goes back, which an iPhone can not', async () => {
    await open('android', 'and-catalog')
    await startPhoneRecording(project)
    await act({ kind: 'back' })
    expect(steps()).toMatchObject([{ kind: 'back' }])
    expect(fake.received.filter(({ path }) => path === '/back')).toHaveLength(1)
    await stopPhoneRecording()
    await fake.close()
    await open('ios')
    await startPhoneRecording(project)
    await act({ kind: 'back' })
    expect(steps()).toHaveLength(1)
    expect(fake.received.some(({ path }) => path === '/back')).toBe(false)
  })
})

describe('swipes', () => {
  const hidden = (xml: string): string =>
    xml.replaceAll(/<[^>]* name="product-item-1"[^>]*>/g, (element) =>
      element.replace('visible="true"', 'visible="false"')
    )

  it('stay when the element was not there at all before: iOS has nothing to scroll to', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    const shown = fixture('ios-catalog')
    fake.show(shown.replaceAll('product-item-1"', 'something-else"'))
    await act({ kind: 'refresh' })
    await act({ kind: 'swipe', fromX: 200, fromY: 600, toX: 200, toY: 300 })
    fake.show(shown)
    await act({ kind: 'refresh' })
    await tapAt(100, 222)
    expect(sent<MobileEvent>('mobile-event').some(({ type }) => type === 'scrolledTo')).toBe(false)
    expect(steps().map(({ kind }) => kind)).toEqual(['swipe', 'click'])
  })

  it('become one step to what they brought into view', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    const shown = fixture('ios-catalog')
    // There before the swipes, further down
    fake.show(hidden(shown))
    await act({ kind: 'refresh' })
    const up = { kind: 'swipe', fromX: 200, fromY: 600, toX: 200, toY: 300 } as const
    await act(up)
    await act(up)
    fake.show(shown)
    await act({ kind: 'refresh' })
    await tapAt(100, 222)
    const [one, two, click] = steps()
    expect([one, two]).toMatchObject([
      { kind: 'swipe', direction: 'up' },
      { kind: 'swipe', direction: 'up' }
    ])
    expect(sent<MobileEvent>('mobile-event')).toContainEqual({
      type: 'scrolledTo',
      swipes: [one.id, two.id],
      step: expect.objectContaining({
        kind: 'scrollTo',
        element: (click as Extract<Step, { kind: 'click' }>).element
      })
    })
  })

  it('stay when a keyboard was open, over which iOS does not scroll to an element', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    const shown = fixture('ios-catalog')
    const key =
      '<XCUIElementTypeKey name="q" label="q" visible="true" x="0" y="700" width="40" height="40"/>'
    fake.show(hidden(shown).replace('</XCUIElementTypeApplication>', `${key}$&`))
    await act({ kind: 'refresh' })
    await act({ kind: 'swipe', fromX: 200, fromY: 600, toX: 200, toY: 300 })
    fake.show(shown)
    await act({ kind: 'refresh' })
    await tapAt(100, 222)
    expect(steps().map(({ kind }) => kind)).toEqual(['swipe', 'click'])
    expect(sent<MobileEvent>('mobile-event').some(({ type }) => type === 'scrolledTo')).toBe(false)
  })

  it('stay when the element was in view all along', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    await act({ kind: 'swipe', fromX: 200, fromY: 600, toX: 210, toY: 300 })
    await tapAt(100, 222)
    expect(sent<MobileEvent>('mobile-event').some(({ type }) => type === 'scrolledTo')).toBe(false)
    expect(steps().map(({ kind }) => kind)).toEqual(['swipe', 'click'])
  })
})

describe('checks', () => {
  const click = (label: string, items = mocks.menu): void => {
    const all = items.flatMap((item) => [item, ...(item.submenu ?? [])])
    all.find((item) => item.label === label)?.click?.()
  }

  it('offers what the element has, and asks for its text', async () => {
    await open('ios')
    await startPhoneRecording(project)
    setPhonePick('assert')
    await tapAt(100, 242)
    expect(sent('recorder-picked')).toEqual([{ cancelled: true, reason: 'asserted' }])
    click('Check its text is exactly…')
    click('Check it is visible')
    expect(sent('add-assertion-step')).toEqual([
      { pendingAssertion: 'textEquals', element: expect.any(Object), text: 'Username' },
      expect.objectContaining({ kind: 'assert', check: 'displayed' })
    ])
    // Clicks are taps again
    expect((await tapAt(200, 280)).field).toBeDefined()
  })

  it.each([
    ['the recording was stopped', (): unknown => stopPhoneRecording()],
    ['picking was ended', (): unknown => setPhonePick(null)]
  ])('opens no menu when %s meanwhile', async (_when, stop) => {
    await open('ios')
    await startPhoneRecording(project)
    setPhonePick('assert')
    fake.answer = ({ path }): unknown => {
      if (path.endsWith('/text')) void stop()
      return undefined
    }
    await actOnPhone(screen().revision, { kind: 'tap', x: 100, y: 242 })
    expect(mocks.menu).toEqual([])
  })

  it('looks for words when a check gets another element', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    setPhonePick('repickCheck')
    await tapAt(100, 222)
    expect(sent('recorder-picked')).toMatchObject([
      { element: { locator: { value: 'product-title-1' } } }
    ])
  })

  describe('of a button being enabled', () => {
    const ENABLED = ['Check it is enabled', 'is enabled']
    const labels = (): string[] =>
      mocks.menu.flatMap(({ label, submenu }) => [label, ...(submenu ?? []).map((i) => i.label)])
    const added = (): object[] => sent('add-assertion-step')

    it('is about the button, not its words, which Android always calls enabled', async () => {
      await open('android', 'and-catalog')
      await startPhoneRecording(project)
      setPhonePick('assert')
      await tapAt(860, 200)
      ENABLED.forEach((label) => click(label))
      click('Check it is visible')
      const on = (locator: object): object => expect.objectContaining({ locator })
      const button = on({ by: 'resourceId', value: 'sort-button' })
      expect(added()).toMatchObject([
        { check: 'enabled', element: button },
        { until: 'enabled', element: button },
        { check: 'displayed', element: on({ by: 'mobileText', text: 'Sort' }) }
      ])
      // Another element for such a check
      setPhonePick('repickEnabled')
      await tapAt(860, 200)
      expect(sent('recorder-picked').at(-1)).toMatchObject({ element: button })
    })

    it('finds a button without an id by its place, never by its words', async () => {
      await open('android', 'and-catalog')
      await startPhoneRecording(project)
      fake.show(
        fixture('and-catalog').replace(/ content-desc="Sort"| resource-id="sort-button"/g, '')
      )
      await act({ kind: 'refresh' })
      setPhonePick('assert')
      await tapAt(860, 200)
      click(ENABLED[0])
      expect(added()).toMatchObject([{ element: { locator: { by: 'xpath' } } }])
    })

    it('is about a button that is off, which takes no taps', async () => {
      await open('android', 'and-catalog')
      await startPhoneRecording(project)
      fake.show(
        fixture('and-catalog').replace(
          /(resource-id="sort-button" clickable=)"true" enabled="true"/,
          '$1"false" enabled="false"'
        )
      )
      await act({ kind: 'refresh' })
      setPhonePick('assert')
      await tapAt(860, 200)
      click(ENABLED[0])
      expect(added()).toMatchObject([{ element: { locator: { value: 'sort-button' } } }])
    })

    it('is not offered for words that are in no button', async () => {
      await open('android', 'and-catalog')
      await startPhoneRecording(project)
      setPhonePick('assert')
      await tapAt(100, 200)
      expect(labels()).toContain('Check it is visible')
      ENABLED.forEach((label) => expect(labels()).not.toContain(label))
      setPhonePick('repickEnabled')
      expect(await tapAt(100, 200)).toEqual({ hint: 'nothingHere' })
    })
  })

  it('never reads a password', async () => {
    await open('ios')
    await startPhoneRecording(project)
    setPhonePick('assert')
    await tapAt(200, 360)
    const labels = mocks.menu.map(({ label }) => label)
    expect(labels).toContain('Check it is visible')
    expect(labels).not.toContain('Check its value is…')
    expect(fake.received.some(({ path }) => path.endsWith('/text'))).toBe(false)
  })

  describe('of a field that shows its password', () => {
    const VALUE = 'Check its value is…'
    const labels = (): string[] => mocks.menu.map(({ label }) => label)
    const typed = (element: ElementTarget): Step[] => [
      { id: 't', kind: 'type', element, text: '', secret: true, secretName: 'RAIDER_SECRET_1' }
    ]
    const shownIos = (xml: string): string =>
      xml
        .replace('XCUIElementTypeSecureTextField', 'XCUIElementTypeTextField')
        .replace('value="Enter password"', `value="${DEMO.password}"`)
    const shownAndroid = (xml: string): string =>
      xml.replace('password="true"', 'password="false"').replace(/•+/, DEMO.password)
    const check = async (os: 'ios' | 'android', y = os === 'ios' ? 360 : 980): Promise<void> => {
      await act({ kind: 'refresh' })
      mocks.menu = []
      setPhonePick('assert')
      await tapAt(200, y)
      expect(labels()).toContain('Check it is visible')
    }

    beforeEach(() => vi.stubEnv('RAIDER_SECRET_1', DEMO.password))

    it.each([
      ['ios', shownIos],
      ['android', shownAndroid]
    ] as const)('is not offered on %s, however the field is found now', async (os, shown) => {
      await open(os)
      await startPhoneRecording(project)
      fake.show(shown(fixture(os === 'ios' ? 'ios-login' : 'and-login')))
      await check(os)
      expect(labels()).not.toContain(VALUE)
      expect(labels()).toContain('Some checks are left out: there could be a password')
      // The other field is as before
      await check(os, os === 'ios' ? 280 : 730)
      expect(labels()).toContain(VALUE)
      expect(JSON.stringify(mocks.send.mock.calls)).not.toContain(DEMO.password)
    })

    it.each(['by its name', 'by what is in it'])(
      'is not offered after steps that left it shown: known %s',
      async (how) => {
        const byName = how === 'by its name'
        await open('ios', 'ios-login')
        fake.show(shownIos(fixture('ios-login')).replace('name="username', 'name="user'))
        await startPhoneRecording(project)
        const value = byName ? 'password-input' : 'login-button'
        if (byName) vi.stubEnv('RAIDER_SECRET_1', 'another one')
        const locator = { by: 'accessibilityId', value } as const
        await replayStepsOnPhone(typed({ strategy: 'xpath', value: '//gone', os: 'ios', locator }))
        fake.show(shownIos(fixture('ios-login')))
        await check('ios')
        expect(labels()).not.toContain(VALUE)
      }
    )

    it('is not mistaken for another field that is in its place', async () => {
      await open('ios')
      await startPhoneRecording(project)
      const other = shownIos(fixture('ios-login')).replace(DEMO.password, 'Berlin')
      fake.show(other.replace(/password-input|Password input|Enter password/g, 'city'))
      await check('ios')
      expect(labels()).toContain(VALUE)
    })

    // Android's name for a field with a label only, and none at all
    it.each([
      [
        'another label',
        (xml: string): string => xml.replace('label="Your answer"', 'label="City"')
      ],
      ['another placeholder', (xml: string): string => xml.replace(/Type here/g, 'Enter city')],
      ['no name', (xml: string): string => xml.replace(/answer-input|Your answer/g, '')],
      [
        'no name of its own',
        (xml: string): string =>
          xml.replace('label="Your answer"', '').replace(/username-/g, 'answer-')
      ]
    ])('records what is typed into another field in its place, with %s', async (_what, change) => {
      await open('ios')
      // None of its names says password: one that does is enough by itself
      const login = fixture('ios-login')
        .replace('password-input', 'answer-input')
        .replace('Password input', 'Your answer')
        .replace(/Enter password/g, 'Type here')
      fake.show(login)
      await startPhoneRecording(project)
      fake.show(change(shownIos(login).replace(DEMO.password, '')))
      await act({ kind: 'refresh' })
      expect((await tapAt(200, 360)).field).toMatchObject({ secret: false })
      await act({ kind: 'type', text: 'Berlin' })
      expect(steps()).toMatchObject([{ kind: 'type', text: 'Berlin' }])
    })

    it.each([
      ['ios', 'label="Password input"', 360],
      ['android', 'content-desc="Password input"', 980]
    ] as const)(
      'is not mistaken for the next field of a form on %s that asks for all in one',
      async (os, label, y) => {
        // One id for all, and a placeholder is all that says what the field is for
        const xml = fixture(os === 'ios' ? 'ios-login' : 'and-login')
          .replace(label, '')
          .replace('password="true"', 'hint="Enter password" password="true"')
          .replaceAll('password-input', 'answer')
        await open(os)
        await startPhoneRecording(project)
        fake.show(xml)
        await act({ kind: 'refresh' })
        expect((await tapAt(200, y)).field).toMatchObject({ secret: true })
        await act({ kind: 'type', text: 'hunter2' })

        const next = (os === 'ios' ? shownIos : shownAndroid)(xml).replace(DEMO.password, '')
        fake.show(next.replaceAll('Enter password', 'Nickname'))
        await act({ kind: 'refresh' })
        expect((await tapAt(200, y)).field).toMatchObject({ secret: false })
        await act({ kind: 'type', text: 'annie' })
        expect(steps().at(-1)).toMatchObject({ kind: 'type', text: 'annie' })
        await check(os)
        expect(labels()).toContain(VALUE)

        // The same field, now showing its password
        fake.show(next)
        await act({ kind: 'refresh' })
        expect((await tapAt(200, y)).field).toMatchObject({ secret: true })

        // Recording on from the password step, which only has what is saved
        const saved = steps().find((step) => step.kind === 'type' && step.secret)!
        await stopPhoneRecording()
        await startPhoneRecording(project)
        fake.show(xml)
        await replayStepsOnPhone([{ ...saved, secretName: 'RAIDER_SECRET_1' } as Step])
        for (const [screen, secret] of [
          [next.replaceAll('Enter password', 'Nickname'), false],
          [next, true]
        ] as const) {
          fake.show(screen)
          await act({ kind: 'refresh' })
          expect((await tapAt(200, y)).field).toMatchObject({ secret })
        }
      }
    )

    it.each(['ios', 'android'] as const)(
      'is known on %s by the password in it when all else changed',
      async (os) => {
        const shown = (os === 'ios' ? shownIos : shownAndroid)(
          fixture(os === 'ios' ? 'ios-login' : 'and-login')
        ).replace(/password-input|Password input|Enter password/g, 'Hide it')
        await open(os)
        await startPhoneRecording(project)
        fake.show(shown)
        await act({ kind: 'refresh' })
        const y = os === 'ios' ? 360 : 980
        expect((await tapAt(200, y)).field).toMatchObject({ secret: false })
        await replayStepsOnPhone(typed({ strategy: 'xpath', value: '//gone', os }))
        fake.show(shown)
        await act({ kind: 'refresh' })
        expect((await tapAt(200, y)).field).toMatchObject({ secret: true })
      }
    )

    it.each(['ios', 'android'] as const)(
      'is not mistaken on %s for a field with the password in its text',
      async (os) => {
        const [email, password] = os === 'ios' ? [280, 360] : [730, 980]
        const login = fixture(os === 'ios' ? 'ios-login' : 'and-login')
        await open(os)
        await startPhoneRecording(project)
        await tapAt(200, password)
        await act({ kind: 'type', text: 'bob12345' })
        fake.show(
          login.replace(/(text|value)="(bob@example.com|Enter email)"/, '$1="bob12345@example.com"')
        )
        await act({ kind: 'refresh' })
        expect((await tapAt(200, email)).field).toMatchObject({ secret: false })
        // Its value can't be checked, but what is typed there next is an address again
        await check(os, email)
        expect(labels()).not.toContain(VALUE)
        expect((await tapAt(200, email)).field).toMatchObject({ secret: false })
      }
    )

    it('is one when it is shown already as the recording starts', async () => {
      await open('ios')
      const shown = shownIos(fixture('ios-login'))
      // Never hidden: a session starts with the app's first screen, which has it hidden
      fake.answer = ({ path }): unknown => (path === '/source' ? shown : undefined)
      await startPhoneRecording(project)
      expect((await tapAt(200, 360)).field).toMatchObject({ secret: true })
      await act({ kind: 'type', text: 'hunter2' })
      expect(steps()).toMatchObject([{ kind: 'type', text: '', secret: true }])
      await check('ios')
      expect(labels()).not.toContain(VALUE)
      expect((await tapAt(200, 280)).field).toMatchObject({ secret: false })
    })

    it('is one too when another field has the same names', async () => {
      await open('android')
      const field = (y: number): string =>
        `<a class="android.widget.EditText" resource-id="password" clickable="true" text="" bounds="[0,${y}][900,${y + 100}]"/>`
      await startPhoneRecording(project)
      fake.show(`<hierarchy width="1080" height="2400">${field(100)}${field(300)}</hierarchy>`)
      await act({ kind: 'refresh' })
      expect((await tapAt(200, 350)).field).toMatchObject({ secret: true })
    })

    it('keeps what is typed there while it is shown', async () => {
      await open('ios')
      await startPhoneRecording(project)
      fake.show(shownIos(fixture('ios-login')))
      await act({ kind: 'refresh' })
      expect((await tapAt(200, 360)).field).toMatchObject({ secret: true })
      await act({ kind: 'type', text: 'hunter2' })
      expect(steps()).toMatchObject([{ kind: 'type', text: '', secret: true }])
      expect(JSON.stringify(mocks.send.mock.calls)).not.toContain('hunter2')
    })
  })

  it('gives a step another element', async () => {
    await open('ios')
    await startPhoneRecording(project)
    setPhonePick('repick')
    await tapAt(200, 440)
    expect(sent('recorder-picked')).toEqual([
      {
        element: expect.objectContaining({
          locator: { by: 'accessibilityId', value: 'login-button' }
        }),
        secret: false
      }
    ])
    expect(steps()).toEqual([])
  })
})

describe('running the earlier steps', () => {
  const on = (value: string): Extract<Step, { kind: 'click' }>['element'] => ({
    strategy: 'xpath',
    value: '',
    os: 'ios',
    locator: { by: 'accessibilityId', value }
  })
  const login: Step[] = [
    { id: '1', kind: 'openApp', os: 'ios' },
    { id: '2', kind: 'type', element: on('username-input'), text: DEMO.user },
    {
      id: '3',
      kind: 'type',
      element: on('password-input'),
      text: '',
      secret: true,
      secretName: 'RAIDER_SECRET_DEMO'
    },
    { id: '4', kind: 'click', element: on('login-button') },
    { id: '5', kind: 'assert', check: 'displayed', element: on('product-item-1') }
  ]

  it('gets to where they lead, with the password from the environment', async () => {
    await open('ios')
    vi.stubEnv('RAIDER_SECRET_DEMO', DEMO.password)
    await startPhoneRecording(project)
    expect(await replayStepsOnPhone(login)).toEqual({ success: true, skippedStepIds: [] })
    expect(sent('replay-progress').at(-1)).toEqual({ current: 5, total: 5, skipped: false })
    await tapAt(100, 222)
    expect(steps()).toHaveLength(1)
  })

  it('says which step failed', async () => {
    await open('ios')
    vi.stubEnv('RAIDER_SECRET_DEMO', undefined)
    await startPhoneRecording(project)
    const result = await replayStepsOnPhone(login)
    expect(result).toMatchObject({ success: false, failedStepId: '3' })
    expect(result.error).toContain('RAIDER_SECRET_DEMO')
    const wrong = await replayStepsOnPhone([login[4]])
    expect(wrong).toMatchObject({ success: false, failedStepId: '5' })
  })

  it('stops when told to', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const replay = replayStepsOnPhone([login[4]])
    setTimeout(cancelPhoneReplay, 50)
    expect(await replay).toEqual({ success: false, cancelled: true })
  })

  it('stops at once, though the phone does not answer', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.answer = ({ path }): unknown =>
      path.endsWith('/displayed') ? new Promise(() => {}) : undefined
    const replay = replayStepsOnPhone([{ ...login[4], element: on('login-button') } as Step])
    await vi.waitFor(() => expect(fake.received.at(-1)?.path).toMatch(/displayed$/))
    const before = Date.now()
    cancelPhoneReplay()
    expect(await replay).toEqual({ success: false, cancelled: true })
    expect(Date.now() - before).toBeLessThan(1000)
  })

  const sentTo = (part: string): unknown[] =>
    fake.received.filter(({ path }) => path.endsWith(part)).map(({ body }) => body)

  it('swipes, scrolls, and empties a field before it types', async () => {
    await open('ios')
    await startPhoneRecording(project)
    fake.received.length = 0
    const result = await replayStepsOnPhone([
      { id: '1', kind: 'swipe', os: 'ios', direction: 'left' },
      { id: '2', kind: 'scrollTo', element: on('login-button') },
      { id: '3', kind: 'type', element: on('username-input'), text: 'bob' }
    ])
    expect(result).toMatchObject({ success: true })
    expect(sentTo('/execute/sync')).toEqual([
      { script: 'mobile: swipe', args: [{ direction: 'left' }] },
      { script: 'mobile: scrollToElement', args: [{ elementId: expect.any(String) }] }
    ])
    const order = fake.received.map(({ path }) => path.replace(/.*\//, ''))
    expect(order.indexOf('clear')).toBeGreaterThan(-1)
    expect(order.indexOf('clear')).toBeLessThan(order.indexOf('value'))
  })

  it('tells "is" from "contains", and shown from hidden', async () => {
    await open('ios')
    await startPhoneRecording(project)
    const element = {
      ...on(''),
      locator: { by: 'mobileText' as const, text: 'Username' }
    }
    const ends = async (step: object): Promise<boolean> =>
      (await replayStepsOnPhone([{ id: 'x', element, ...step } as Step])).success
    const text = (check: string, expected: string): object => ({ kind: 'assert', check, expected })
    expect(await ends(text('textEquals', 'Username'))).toBe(true)
    expect(await ends(text('textEquals', 'User'))).toBe(false)
    expect(await ends(text('textIncludes', 'User'))).toBe(true)
    expect(await ends({ kind: 'assert', check: 'notDisplayed' })).toBe(false)
    expect(await ends({ kind: 'wait', until: 'hidden', element: on('not-there') })).toBe(true)
    fake.answer = ({ path }): unknown => (path.endsWith('/displayed') ? false : undefined)
    expect(await ends({ kind: 'assert', check: 'notDisplayed' })).toBe(true)
    expect(await ends({ kind: 'assert', check: 'displayed' })).toBe(false)
    // Nor is a hidden element tapped
    expect(await ends({ kind: 'click' })).toBe(false)
    expect(sentTo('/click')).toEqual([])
  }, 15_000)

  it('reads no variable that is not for a test', async () => {
    await open('ios')
    vi.stubEnv('GITHUB_TOKEN', 'ghp_x')
    await startPhoneRecording(project)
    const step = { ...login[2], secretName: 'GITHUB_TOKEN' }
    expect(await replayStepsOnPhone([step])).toMatchObject({ success: false })
    expect(sentTo('/value')).toEqual([])
    const { phone, options } = {
      phone: { find: vi.fn() } as unknown as Phone,
      options: { timeoutMs: 10, signal: new AbortController().signal, onProgress: vi.fn() }
    }
    // The reader of the steps refuses it already; the runner does too
    const result = await replayOnPhone(phone, [step as Step], options)
    expect(result).toMatchObject({ success: false, failedStepId: '3' })
    expect(result.error).toContain('GITHUB_TOKEN')
    expect(phone.find).not.toHaveBeenCalled()
  })
})
