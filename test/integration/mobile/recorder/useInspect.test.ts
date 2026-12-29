// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileEvent } from '@shared/types/mobile'
import type { MobileActionResult, MobileScreen, UsePurpose } from '@shared/types/mobileScreen'
import type { InspectedElement, InspectWay, InspectWhich } from '@shared/types/inspect'
import type { Step } from '@shared/types/step'
import { DEMO, fixture, startFakeAppium, type FakeAppium } from '../../../helpers/fakeAppium'

interface MenuItem {
  label: string
  click?: () => void
  submenu?: MenuItem[]
}

const mocks = vi.hoisted(() => ({ menu: [] as MenuItem[], warn: vi.fn(), send: vi.fn() }))
vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: MenuItem[]): { popup: () => void } => {
      mocks.menu = items
      return { popup: (): void => {} }
    }
  }
}))
vi.mock('../../../../src/main/handlers/run/runner', () => ({ isRunActive: (): boolean => false }))
vi.mock('../../../../src/main/handlers/mobile/ensureReady', () => ({
  ensureReady: async (): Promise<object> => ({ ready: true }),
  cancelPrepare: vi.fn()
}))
vi.mock('../../../../src/main/handlers/mobile/deviceRuns', () => ({
  deviceRuns: async (): Promise<boolean> => true
}))
vi.mock('../../../../src/main/handlers/mobile/appiumServer', () => ({
  ownsAppium: (): boolean => false
}))
vi.mock('../../../../src/main/utils/safeLog', () => ({ safeWarn: mocks.warn }))
vi.mock('../../../../src/main/handlers/appState', () => ({
  appState: {
    mainWindow: { isDestroyed: (): boolean => false, webContents: { send: mocks.send } },
    recorderSettings: { explicitWait: 0.3 }
  }
}))

import {
  actionFrom,
  actOnPhone,
  inspectOnPhone,
  phoneAttributes,
  phoneTree,
  proveOnPhone,
  searchOnPhone,
  setPhonePick,
  startPhoneRecording,
  stopPhoneRecording
} from '../../../../src/main/handlers/mobile/recorder/recorder'

let fake: FakeAppium
let project: string
/** Everything that the window got as an answer */
let answers: unknown[]

const sent = <T>(channel: string): T[] =>
  mocks.send.mock.calls.filter(([name]) => name === channel).map(([, value]) => value as T)
const screen = (): MobileScreen => {
  const screens = sent<MobileEvent>('mobile-event').filter((e) => e.type === 'screen')
  return (screens.at(-1) as { screen: MobileScreen }).screen
}
const steps = (): Step[] => sent<Step>('new-recorded-step')
const labels = (): string[] =>
  mocks.menu.flatMap(({ label, submenu }) => [label, ...(submenu ?? []).map((i) => i.label)])
const click = (label: string): void => mocks.menu.find((item) => item.label === label)?.click?.()
const asked = (end: string): number => fake.received.filter(({ path }) => path.endsWith(end)).length

const keep = <T>(answer: T): T => {
  answers.push(answer)
  return answer
}
const inspect = (which: InspectWhich): InspectedElement => {
  const answer = keep(inspectOnPhone(screen().revision, which))
  if ('hint' in answer) throw new Error(answer.hint)
  return answer
}
const optionOf = ({ options }: InspectedElement, way: InspectWay, value?: string): number =>
  options.findIndex((option) => option.way === way && (!value || option.value === value))
const use = async (
  { element, chosen }: InspectedElement,
  purpose: UsePurpose,
  option = chosen
): Promise<MobileActionResult> => {
  const action = { kind: 'use', element, option, purpose } as const
  const { revision, ...result } = keep(await actOnPhone(screen().revision, action))
  if (revision !== undefined && result.hint !== 'ended') expect(revision).toBe(screen().revision)
  return result
}
const refresh = (): Promise<MobileActionResult> => actOnPhone(0, { kind: 'refresh' })

const start = async (os: 'ios' | 'android', first?: string): Promise<void> => {
  fake = await startFakeAppium(os, { first })
  vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(fake.port))
  await writeFile(
    join(project, 'config', 'capabilities.yml'),
    `platformName: ${os === 'ios' ? 'iOS' : 'Android'}\nappium:options:\n  deviceName: My phone\n  platformVersion: '26.0'\n  app: app.zip\n`
  )
  expect(await startPhoneRecording(project)).toMatchObject({ success: true })
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'phone-inspect-'))
  await mkdir(join(project, 'config'))
  mocks.menu = []
  answers = []
  mocks.warn.mockClear()
  mocks.send.mockClear()
  process.defaultApp = true
})
afterEach(async () => {
  await stopPhoneRecording()
  await fake.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
  await rm(project, { recursive: true, force: true })
})

const LOGIN = { x: 200, y: 440 }
const USER = { x: 200, y: 280 }
const PASSWORD = { x: 200, y: 360 }

describe('looking at an element', () => {
  it('asks the phone nothing and records nothing', async () => {
    await start('ios')
    const before = fake.received.length
    const login = inspect(LOGIN)
    expect(login).toMatchObject({ name: 'Login', enabled: true, chosen: 0 })
    expect(login.options[0]).toMatchObject({ way: 'id', value: 'login-button' })
    expect(searchOnPhone(screen().revision, 'login').length).toBeGreaterThan(0)
    expect(phoneTree(screen().revision)).toHaveLength(screen().elements.length)
    expect(phoneAttributes(screen().revision, login.element)).toContainEqual({
      name: 'name',
      value: 'login-button'
    })
    expect(fake.received).toHaveLength(before)
    expect(steps()).toEqual([])
  })

  it('goes further inside with each click on the same spot, then starts over, and back out', async () => {
    await start('android')
    const at = { x: 540, y: 1180 }
    const first = inspect(at)
    const inner = inspect({ ...at, after: first.element })
    expect([first.kind, inner.kind]).toEqual(['button', 'text'])
    expect(inspect({ ...at, after: inner.element }).element).toBe(first.element)
    // Another place starts with what is there
    expect(inspect({ x: 500, y: 730, after: inner.element }).kind).toBe('field')
    expect(inspect({ around: inner.element }).element).toBe(first.element)
    expect(inspect({ element: inner.element }).element).toBe(inner.element)
  })

  it('takes nothing that is about another screen, or no element', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    const { revision, elements } = screen()
    const changed = { hint: 'changed' }
    expect(inspectOnPhone(revision - 1, LOGIN)).toEqual(changed)
    expect(inspectOnPhone('1', LOGIN)).toEqual(changed)
    expect(searchOnPhone(revision - 1, 'login')).toEqual([])
    expect(searchOnPhone(revision, 'a'.repeat(201))).toEqual([])
    expect(searchOnPhone(revision, { text: 'login' })).toEqual([])
    expect(phoneTree(revision + 1)).toEqual([])
    expect(phoneAttributes(revision, elements.length)).toEqual([])
    expect(phoneAttributes(revision, '__proto__')).toEqual([])
    for (const option of [-1, 0.5, 99, '0', null]) {
      expect(await proveOnPhone(revision, login.element, option)).toBeNull()
    }
    expect(await proveOnPhone(revision, login.element + 1, 0)).toBeNull()
    expect(await proveOnPhone(revision - 1, login.element, 0)).toBeNull()
    expect(await use({ ...login, element: login.element + 1 }, 'tap')).toEqual(changed)
    expect(await use(login, 'tap', 99)).toEqual(changed)
    for (const which of [null, 'x', {}, { element: elements.length }, { element: -1 }]) {
      expect(inspectOnPhone(revision, which)).toEqual({ hint: 'nothingHere' })
    }
    expect(actionFrom({ kind: 'use', element: 1, option: 0, purpose: 'run' })).toBeNull()
    expect(actionFrom({ kind: 'use', element: -1, option: 0, purpose: 'tap' })).toBeNull()
    expect(asked('/elements')).toBe(0)
    expect(steps()).toEqual([])
  })

  it('says when the screen could not be read, or the recording is over', async () => {
    await start('ios')
    fake.answer = ({ path }): unknown => (path === '/source' ? 'no tree' : undefined)
    await refresh()
    expect(inspectOnPhone(screen().revision, LOGIN)).toEqual({ hint: 'unreadable' })
    await stopPhoneRecording()
    expect(inspectOnPhone(1, LOGIN)).toEqual({ hint: 'ended' })
  })
})

describe('asking the phone about an option', () => {
  it('asks for that one only, and says what it finds there now', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    const { revision } = screen()
    expect(await proveOnPhone(revision, login.element, 0)).toEqual({ count: 1, what: 'only' })
    expect(asked('/elements')).toBe(1)
    expect(asked('/rect')).toBe(1)
    fake.show(fixture('ios-catalog'))
    expect(await proveOnPhone(revision, login.element, 0)).toEqual({ count: 0, what: 'none' })
  })

  it.each([
    ['another element is selected', (): unknown => inspect(USER)],
    ['the user does something', (): unknown => refresh()],
    ['the recording stops', (): unknown => stopPhoneRecording()]
  ])('drops the answer when %s meanwhile', async (_when, change) => {
    await start('ios')
    const login = inspect(LOGIN)
    let done: unknown
    fake.answer = async ({ path }): Promise<unknown> => {
      if (path !== '/elements') return undefined
      done = change()
      await new Promise((resolve) => setTimeout(resolve, 30))
      return undefined
    }
    expect(await proveOnPhone(screen().revision, login.element, 0)).toBeNull()
    await done
    expect(asked('/rect')).toBe(0)
    expect(mocks.warn).not.toHaveBeenCalled()
  })

  it('ends the recording when the session is over', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    fake.sessions = 0
    expect(await proveOnPhone(screen().revision, login.element, 0)).toEqual({ hint: 'ended' })
    expect(sent<MobileEvent>('mobile-event').at(-1)).toEqual({ type: 'screen', screen: null })
  })
})

describe('tapping it', () => {
  it('records the step with the option that was chosen, and proves that first', async () => {
    await start('android')
    const login = inspect({ x: 540, y: 1180 })
    const spoken = optionOf(login, 'spoken')
    expect(await use(login, 'tap', spoken)).toEqual({})
    expect(steps()).toMatchObject([
      { kind: 'click', element: { locator: { by: 'accessibilityId', value: 'Login' } } }
    ])
    const paths = fake.received.map(({ path }) => path.replace(/element-\d+/, 'e'))
    expect(paths.indexOf('/elements')).toBeLessThan(paths.indexOf('/element/e/click'))
  })

  it('records the same as a click on the picture with the option it starts with', async () => {
    await start('ios')
    await use(inspect(LOGIN), 'tap')
    await actOnPhone(screen().revision, { kind: 'tap', ...LOGIN })
    const [used, clicked] = steps().map((step) => ({ ...step, id: '' }))
    expect(used).toEqual(clicked)
  })

  it('presses nothing when the phone shows something else by now, and shows that', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    fake.show(fixture('ios-catalog'))
    const { revision } = screen()
    expect(await use(login, 'tap')).toEqual({ hint: 'changed' })
    expect(screen().revision).toBeGreaterThan(revision)
    expect(asked('/click')).toBe(0)
    expect(steps()).toEqual([])
  })

  it('refuses the keys of the keyboard, what is behind it, and what is not on the screen', async () => {
    await start('ios', 'ios-login-typed')
    const keys = phoneTree(screen().revision).flatMap(({ type }, i) => (type === 'Key' ? [i] : []))
    expect(await use(inspect({ element: keys[0] }), 'tap')).toHaveProperty('hint')
    const hidden = screen().elements.findIndex(({ visible }) => !visible)
    expect(await use(inspect({ element: hidden }), 'tap')).toEqual({ hint: 'notVisible' })
    expect(asked('/click')).toBe(0)
  })

  it('refuses what has another button in its middle, where the phone would tap', async () => {
    await start('android')
    const button = (id: string, bounds: string, inside = ''): string =>
      `<android.view.ViewGroup class="android.view.ViewGroup" resource-id="${id}" clickable="true" enabled="true" bounds="${bounds}">${inside}</android.view.ViewGroup>`
    const card = button('card', '[0,0][1080,600]', button('buy', '[400,200][700,400]'))
    fake.show(`<hierarchy width="1080" height="2400">${card}</hierarchy>`)
    await refresh()
    expect(await use(inspect({ element: 0 }), 'tap')).toEqual({ hint: 'buttonInMiddle' })
    expect(asked('/click')).toBe(0)
  })

  it('leads to typing for a field, and to the same step', async () => {
    await start('ios')
    const user = inspect(USER)
    expect(await use(user, 'tap', optionOf(user, 'place'))).toEqual({
      field: { name: 'Username input', secret: false }
    })
    expect(asked('/click')).toBe(0)
    await actOnPhone(screen().revision, { kind: 'type', text: DEMO.user })
    expect(steps()).toMatchObject([
      { kind: 'type', text: DEMO.user, element: { locator: { by: 'xpath' } } }
    ])
  })
})

describe('on the next screen', () => {
  it('finds it again with the option, which stays chosen', async () => {
    await start('ios')
    const user = inspect(USER)
    const place = optionOf(user, 'place')
    await refresh()
    const again = inspect({ again: place })
    expect(again).toMatchObject({ element: user.element, chosen: place })
    expect(again.revision).toBe(screen().revision)
  })

  it('says that it is gone, once', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    fake.show(fixture('ios-catalog'))
    await refresh()
    expect(inspectOnPhone(screen().revision, { again: login.chosen })).toEqual({ hint: 'gone' })
    expect(inspectOnPhone(screen().revision, { again: login.chosen })).toEqual({ hint: 'gone' })
  })
})

describe('adding a check', () => {
  const TEXT = 'Check its text is exactly…'

  it('opens the same menu, for the option', async () => {
    await start('android')
    const username = inspect({ element: inspectText('Username') })
    await use(username, 'check', optionOf(username, 'typedText'))
    click(TEXT)
    expect(sent('add-assertion-step')).toMatchObject([
      {
        pendingAssertion: 'textEquals',
        text: 'Username',
        element: { locator: { text: 'Username', type: 'android.widget.TextView' } }
      }
    ])
    expect(sent('recorder-picked')).toEqual([])
  })

  const inspectText = (text: string): number =>
    phoneTree(screen().revision).findIndex(({ name }) => name === text)

  it('has none of its text when the option could find what is around it', async () => {
    await start('android', 'and-catalog')
    // It finds the words in the button, not the button
    const button = inspect({ x: 860, y: 200 })
    const words = optionOf(button, 'text', 'Sort')
    expect(button.options[words].finds).toEqual({ count: 1, what: 'sameBox' })
    await use(button, 'check', words)
    expect(labels()).toContain('Check it is visible')
    expect(labels()).not.toContain(TEXT)
    expect(labels()).toContain(
      'Some checks are left out: choose an option that finds only this element'
    )
    expect(asked('/text')).toBe(0)
  })

  it('never reads a password', async () => {
    await start('ios')
    await use(inspect(PASSWORD), 'check')
    expect(labels()).toContain('Some checks are left out: there could be a password')
    expect(labels()).not.toContain('Check its value is…')
    expect(asked('/text')).toBe(0)
  })
})

describe('for a step that gets another element', () => {
  it('takes the option, and says whether it is a password field', async () => {
    await start('ios')
    setPhonePick('repick')
    const login = inspect(LOGIN)
    // Nothing is tapped or checked then
    expect(await use(login, 'tap')).toEqual({})
    expect(await use(login, 'check')).toEqual({})
    await use(login, 'repick', optionOf(login, 'place'))
    setPhonePick('repick')
    await use(inspect(PASSWORD), 'repick')
    expect(sent('recorder-picked')).toMatchObject([
      { element: { locator: { by: 'xpath' } }, secret: false },
      { element: { locator: { value: 'password-input' } }, secret: true }
    ])
    expect(steps()).toEqual([])
    expect(asked('/click')).toBe(0)
  })

  it('keeps the rules of the recorder', async () => {
    await start('android', 'and-catalog')
    setPhonePick('repickEnabled')
    const button = inspect({ x: 860, y: 200 })
    const text = phoneTree(screen().revision).findIndex(
      ({ name, type }) => name === 'Sort' && type === 'TextView'
    )
    expect(await use(inspect({ element: text }), 'repick')).toEqual({ hint: 'notOnOff' })
    setPhonePick('repickCheck')
    const bare = screen().elements.findIndex(({ hasText, visible }) => visible && !hasText)
    expect(await use(inspect({ element: bare }), 'repick')).toEqual({ hint: 'noText' })
    setPhonePick('repickEnabled')
    await use(inspect({ element: button.element }), 'repick')
    expect(sent('recorder-picked')).toMatchObject([
      { element: { locator: { value: 'sort-button' } } }
    ])
  })

  it('does nothing when no step is waiting', async () => {
    await start('ios')
    expect(await use(inspect(LOGIN), 'repick')).toEqual({})
    expect(sent('recorder-picked')).toEqual([])
  })
})

describe('copying the Ruby', () => {
  it('is what a recorded step has for it, and nothing is recorded', async () => {
    await start('ios')
    expect(await use(inspect(LOGIN), 'copy')).toEqual({
      ruby: "driver.find_element(accessibility_id: 'login-button')"
    })
    expect(steps()).toEqual([])
  })

  it('answers nothing for what is not there any more', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    fake.show(fixture('ios-catalog'))
    expect(await use(login, 'copy')).toEqual({ hint: 'changed' })
  })
})

describe('a password', () => {
  const SECRET = 'canary-4711x'

  it.each([
    ['ios', USER, PASSWORD, 'XCUIElementTypeSecureTextField', 'XCUIElementTypeTextField'],
    ['android', { x: 500, y: 730 }, { x: 500, y: 980 }, 'password="true"', 'password="false"']
  ] as const)(
    'is in no answer on %s, typed, shown, or repeated elsewhere',
    async (os, user, password, hidden, shown) => {
      await start(os)
      expect(await use(inspect(password), 'tap')).toMatchObject({ field: { secret: true } })
      await actOnPhone(screen().revision, { kind: 'type', text: SECRET })
      expect(steps()).toMatchObject([{ kind: 'type', text: '', secret: true }])

      const xml = fixture(os === 'ios' ? 'ios-login' : 'and-login')
        .replace(hidden, shown)
        .replace('value="Enter password"', `value="${SECRET}"`)
        .replace(/•+/, SECRET)
        .replace(/(text|label)="Login"/, `$1="You typed ${SECRET}"`)
      fake.show(xml)
      await refresh()
      // The fake keeps what was typed as dots: here the app shows it
      fake.answer = ({ path }): unknown => (path === '/source' ? xml : undefined)
      await refresh()
      const { revision, elements } = screen()
      elements.forEach((_element, element) => {
        inspect({ element })
        keep(phoneAttributes(revision, element))
      })
      keep(phoneTree(revision))
      expect(searchOnPhone(revision, SECRET)).toEqual([])
      expect(searchOnPhone(revision, 'canary')).toEqual([])
      const field = inspect(password)
      expect(field).toMatchObject({ kind: 'field', text: null })
      expect(await use(field, 'copy')).toHaveProperty('ruby')
      expect(await use(inspect(password), 'check')).toEqual({})
      expect(labels()).not.toContain('Check its value is…')
      expect(await use(inspect(password), 'tap')).toMatchObject({ field: { secret: true } })
      // The other field can still be read
      expect(inspect(user).text).not.toBeNull()

      const all = JSON.stringify([answers, mocks.send.mock.calls, mocks.warn.mock.calls])
      expect(all).not.toContain(SECRET)
    }
  )
})
