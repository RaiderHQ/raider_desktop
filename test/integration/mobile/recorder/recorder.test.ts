// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileEvent } from '@shared/types/mobile'
import type { MobileAction, MobileActionResult, MobileScreen } from '@shared/types/mobileScreen'
import type { Step } from '@shared/types/step'
import { DEMO, fixture, startFakeAppium, type FakeAppium } from '../../../helpers/fakeAppium'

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
  send: vi.fn()
}))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: MenuItem[]) => {
      mocks.menu = items
      return { popup: (): void => {} }
    }
  }
}))
vi.mock('../../../../src/main/handlers/run/runner', () => ({ isRunActive: () => mocks.running }))
vi.mock('../../../../src/main/handlers/mobile/ensureReady', () => ({
  ensureReady: async () => mocks.ready,
  cancelPrepare: mocks.cancelPrepare
}))
vi.mock('../../../../src/main/handlers/appState', () => ({
  appState: {
    mainWindow: { isDestroyed: () => false, webContents: { send: mocks.send } },
    recorderSettings: { explicitWait: 1 }
  }
}))

import { isPhoneRecording } from '../../../../src/main/handlers/mobile/recorder/active'
import {
  actionFrom,
  actOnPhone,
  cancelPhoneReplay,
  replayStepsOnPhone,
  setPhonePick,
  startPhoneRecording,
  stopPhoneOnQuit,
  stopPhoneRecording
} from '../../../../src/main/handlers/mobile/recorder/recorder'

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
  Object.assign(mocks, { running: false, ready: { ready: true }, menu: [] })
  mocks.send.mockClear()
  mocks.cancelPrepare.mockClear()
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
})

describe('swipes', () => {
  it('become one step to what they brought into view', async () => {
    await open('ios', 'ios-catalog')
    await startPhoneRecording(project)
    const shown = fixture('ios-catalog')
    // It wasn't there before the swipes
    fake.show(shown.replaceAll('product-item-1"', 'something-else"'))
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

  it('gives a step another element', async () => {
    await open('ios')
    await startPhoneRecording(project)
    setPhonePick('repick')
    await tapAt(200, 440)
    expect(sent('recorder-picked')).toEqual([
      {
        element: expect.objectContaining({
          locator: { by: 'accessibilityId', value: 'login-button' }
        })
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
})
