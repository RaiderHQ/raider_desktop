// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileEvent } from '@shared/types/mobile'
import type { MobileActionResult, MobileScreen, UsePurpose } from '@shared/types/mobileScreen'
import type { InspectedElement, InspectWay, InspectWhich } from '@shared/types/inspect'
import type { Step } from '@shared/types/step'
import translations from '../../../../src/renderer/src/assets/translations/en.json'
import { describeStepEnglish } from '@shared/describeStepEnglish'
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

describe('a button on a message of the app', () => {
  it.each([
    ['id', 'android:id/button1'],
    ['text', 'OK']
  ] as const)(
    'is waited for before going back, found by the chosen option: %s',
    async (way, is) => {
      await start('android', 'and-alert')
      const ok = inspect({ x: 900, y: 1370 })
      fake.answer = ({ path }): unknown => {
        if (!path.endsWith('/click')) return undefined
        fake.show(fixture('and-detail'))
        return null
      }
      expect(await use(ok, 'tap', optionOf(ok, way, is))).toEqual({})
      // Looking at something is no step
      inspect({ element: 0 })
      await actOnPhone(screen().revision, { kind: 'back' })
      const [tapped, waited, back] = steps()
      expect(tapped).toMatchObject({ kind: 'click' })
      expect(waited).toMatchObject({ kind: 'wait', until: 'hidden' })
      expect(back).toMatchObject({ kind: 'back' })
      const { element } = tapped as Extract<Step, { kind: 'click' }>
      expect(Object.values(element.locator!)).toContain(is)
      expect((waited as { element?: unknown }).element).toEqual(element)
    }
  )

  it('is not for its place, as for a click on the picture', async () => {
    await start('android', 'and-alert')
    const ok = inspect({ x: 900, y: 1370 })
    fake.answer = ({ path }): unknown => {
      if (!path.endsWith('/click')) return undefined
      fake.show(fixture('and-detail'))
      return null
    }
    await use(ok, 'tap', optionOf(ok, 'place'))
    await actOnPhone(screen().revision, { kind: 'back' })
    expect(steps().map(({ kind }) => kind)).toEqual(['click', 'back'])
  })
})

describe("where the phone's keyboard is", () => {
  const at = (x: number, y: number): unknown => keep(inspectOnPhone(screen().revision, { x, y }))
  const typePassword = async (): Promise<void> => {
    await start('ios', 'ios-login-typed')
    await use(inspect(PASSWORD), 'tap')
    const typed = await actOnPhone(screen().revision, { kind: 'type', text: 'x' })
    expect(typed.hint).toBe('keyboardHidden')
  }

  it('selects what the picture shows there while a password is typed', async () => {
    await typePassword()
    // The bar with suggestions covers its lower half
    const title = at(60, 535)
    expect(title).toMatchObject({ kind: 'text', name: 'Test Credentials', visible: true })
    await use(title as InspectedElement, 'check')
    click('Check its text is exactly…')
    expect(sent('add-assertion-step')).toMatchObject([{ text: 'Test Credentials' }])
    // A tab below the keys, which the phone calls visible
    expect(at(40, 800)).toMatchObject({ name: 'Shop, tab, 1 of 5' })
    expect(await use(at(40, 800) as InspectedElement, 'tap')).toEqual({ hint: 'keyboardHidden' })
  })

  it('says that the keyboard lies over it when no test can use it', async () => {
    await typePassword()
    // On the bar with suggestions, a letter, a tab below the keys, and Return
    for (const [x, y] of [
      [100, 565],
      [60, 600],
      [200, 830],
      [348, 776]
    ])
      expect(at(x, y)).toEqual({ hint: 'keyboardOverHidden' })
    setPhonePick('repick')
    expect(at(100, 565)).toEqual({ hint: 'keyboardPickHidden' })
    expect(asked('/click')).toBe(0)
  })

  it('says that an iPhone hides its keyboard only where it does', () => {
    const { hint } = translations.phoneRecorder
    const saying = Object.entries(hint).filter(([, text]) => text.includes('An iPhone hides it'))
    expect(saying.map(([key]) => key).sort()).toEqual([
      'keyboardHidden',
      'keyboardHiddenNoReturn',
      'keyboardOverHidden',
      'keyboardOverHiddenNoReturn',
      'keyboardPickHidden'
    ])
  })

  it('names no return key where there is none, as on a number pad', async () => {
    const xml = fixture('ios-login-typed').replace(
      /name="Return" label="return"/,
      'name="delete" label="Delete"'
    )
    await start('ios', 'ios-login-typed')
    fake.show(xml)
    await refresh()
    expect(at(60, 600)).toEqual({ hint: 'keyboardOverNoReturn' })
    await use(inspect(PASSWORD), 'tap')
    const typed = await actOnPhone(screen().revision, { kind: 'type', text: 'x' })
    expect(typed.hint).toBe('keyboardHiddenNoReturn')
    expect(at(60, 600)).toEqual({ hint: 'keyboardOverHiddenNoReturn' })
    expect(await use(at(40, 800) as InspectedElement, 'tap')).toEqual({
      hint: 'keyboardHiddenNoReturn'
    })
    expect(await actOnPhone(screen().revision, { kind: 'tap', x: 60, y: 600 })).toMatchObject({
      hint: 'keyboardHiddenNoReturn'
    })
  })

  it('selects nothing behind a keyboard that is in the picture, nor its keys', async () => {
    await start('ios', 'ios-login-typed')
    for (const [x, y] of [
      [60, 535],
      [60, 600],
      [200, 830],
      [348, 776]
    ])
      expect(at(x, y)).toEqual({ hint: 'keyboardOver' })
    setPhonePick('repick')
    expect(at(60, 600)).toEqual({ hint: 'keyboardPick' })
    setPhonePick(null)
    expect(at(60, 522)).toMatchObject({ name: 'Test Credentials' })
    const flagged = screen().elements.filter(({ keyboard, visible }) => keyboard && visible)
    expect(flagged.map(({ rect }) => rect)).toContainEqual({
      x: 0,
      y: 573,
      width: 402,
      height: 301
    })
    expect(flagged.every(({ rect }) => rect.height < 400)).toBe(true)
  })

  it('still selects its keys in the tree', async () => {
    await start('ios', 'ios-login-typed')
    const key = phoneTree(screen().revision).findIndex(({ name }) => name === 'return')
    expect(await use(inspect({ element: key }), 'tap')).toEqual({})
    expect(steps()).toMatchObject([{ kind: 'click' }])
  })
})

describe('a text that an iPhone has twice in the same spot', () => {
  const PRICE = { x: 200, y: 345 }
  const CHECK = 'Check its text is exactly…'

  it('is checked by its id after one click', async () => {
    await start('ios', 'ios-detail')
    const price = inspect(PRICE)
    expect(price.options[price.chosen]).toMatchObject({
      value: 'product-price',
      finds: { what: 'only' }
    })
    await use(price, 'check')
    click(CHECK)
    expect(sent('add-assertion-step')).toMatchObject([
      { text: '$29.99', element: { locator: { by: 'accessibilityId', value: 'product-price' } } }
    ])
    setPhonePick('repickText')
    await use(inspect(PRICE), 'repick')
    expect(sent('recorder-picked').at(-1)).toMatchObject({
      element: { locator: { value: 'product-price' } }
    })
  })

  it('is checked by its words when it has no id', async () => {
    await start('ios')
    const hello = inspect({ x: 100, y: 190 })
    const { finds, way } = hello.options[hello.chosen]
    expect([way, finds]).toEqual(['text', { count: 2, what: 'twice' }])
    expect(await proveOnPhone(screen().revision, hello.element, hello.chosen)).toEqual(finds)
    await use(hello, 'check')
    click(CHECK)
    expect(sent('add-assertion-step')).toMatchObject([
      { text: 'Please login to proceed with checkout' }
    ])
    setPhonePick('repickText')
    expect(await use(inspect({ x: 100, y: 190 }), 'repick')).toEqual({})
    expect(sent('recorder-picked')).toHaveLength(1)
  })

  it('is gone through once with clicks on the same spot', async () => {
    await start('ios', 'ios-catalog')
    const at = { x: 100, y: 247 }
    const card = inspect(at)
    const price = inspect({ ...at, after: card.element })
    expect([card.name, price.name]).toEqual(['Product: Ruby Raider Backpack', '$29.99'])
    expect(price.options[price.chosen]).toMatchObject({ value: 'product-price-1' })
    expect(inspect({ ...at, after: price.element }).element).toBe(card.element)
  })

  it('is tapped as before, also when it is a link', async () => {
    const link = fixture('ios-detail').replace(
      /(name="\$29.99"[^>]*traits=")StaticText/,
      '$1Link, StaticText'
    )
    for (const xml of [fixture('ios-detail'), link]) {
      await start('ios', 'ios-detail')
      fake.show(xml)
      await refresh()
      const before = steps().length
      expect(await use(inspect(PRICE), 'tap')).toEqual({})
      expect(steps()).toHaveLength(before + 1)
      await stopPhoneRecording()
      if (xml !== link) await fake.close()
    }
  })

  it('stays two when the inner one says something else, or is named by the app', async () => {
    await start('ios', 'ios-detail')
    const inner = /<XCUIElementTypeStaticText value="\$29.99" name="\$29.99" label="\$29.99"/
    for (const [name, words] of [
      ['$19.99', '$19.99'],
      ['old-price', '$29.99']
    ]) {
      const xml = fixture('ios-detail').replace(
        inner,
        () => `<XCUIElementTypeStaticText value="${words}" name="${name}" label="${words}"`
      )
      fake.show(xml)
      await refresh()
      const price = inspect(PRICE)
      const id = optionOf(price, 'id', 'product-price')
      expect(price.options[id].finds.what).toBe('sameBox')
    }
  })
})

describe('while the phone is still busy', () => {
  /** Does something the first time that the phone is asked for this */
  const during = (end: string, change: () => unknown): void => {
    let done = false
    fake.answer = ({ path }): unknown => {
      if (!done && path.endsWith(end)) {
        done = true
        change()
      }
      return undefined
    }
  }

  it('never types a password into a step for the field that was selected before', async () => {
    await start('ios')
    const user = inspect(USER)
    during('/elements', () => inspect(PASSWORD))
    expect(await use(user, 'tap')).toEqual({})
    const typed = await actOnPhone(screen().revision, { kind: 'type', text: DEMO.password })
    expect(typed).toMatchObject({ hint: 'changed' })
    expect(steps()).toEqual([])
  })

  it.each([
    ['tap', null],
    ['check', null],
    ['copy', null],
    ['repick', 'repick']
  ] as const)(
    'does nothing with an element that is not selected any more: %s',
    async (to, pick) => {
      await start('ios')
      setPhonePick(pick)
      const login = inspect(LOGIN)
      during('/elements', () => inspect(USER))
      expect(await use(login, to)).toEqual({})
      expect(asked('/click')).toBe(0)
      expect(mocks.menu).toEqual([])
      expect(sent('recorder-picked')).toEqual([])
    }
  )

  it('opens no menu for it either once its text was read', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    during('/text', () => inspect(USER))
    expect(await use(login, 'check')).toEqual({})
    expect(asked('/text')).toBe(1)
    expect(mocks.menu).toEqual([])
  })

  it('chooses no field on the picture once picking began', async () => {
    await start('ios')
    during('/elements', () => setPhonePick('assert'))
    const { field } = await actOnPhone(screen().revision, { kind: 'tap', ...USER })
    expect(field).toBeUndefined()
    setPhonePick(null)
    const typed = await actOnPhone(screen().revision, { kind: 'type', text: 'a' })
    expect(typed).toMatchObject({ hint: 'changed' })
  })

  it('gives an element to no other pick than the one it was clicked for', async () => {
    await start('ios')
    setPhonePick('repick')
    during('/elements', () => setPhonePick('repickEnabled'))
    await actOnPhone(screen().revision, { kind: 'tap', ...LOGIN })
    expect(sent('recorder-picked')).toEqual([])
  })
})

describe('what is chosen for later', () => {
  it('is no field any more once something is selected', async () => {
    await start('ios')
    await actOnPhone(screen().revision, { kind: 'tap', ...USER })
    inspect(LOGIN)
    expect(await actOnPhone(screen().revision, { kind: 'type', text: 'a' })).toMatchObject({
      hint: 'changed'
    })
    expect(steps()).toEqual([])
  })

  it('is no element any more once picking begins or ends', async () => {
    await start('ios')
    const login = inspect(LOGIN)
    setPhonePick('repick')
    expect(await use(login, 'repick')).toEqual({ hint: 'changed' })
    const again = inspect(LOGIN)
    setPhonePick(null)
    expect(await use(again, 'tap')).toEqual({ hint: 'changed' })
  })
})

describe('on the next screen', () => {
  it('finds it again with the option, which stays chosen', async () => {
    await start('ios')
    const user = inspect(USER)
    const place = optionOf(user, 'place')
    await refresh()
    const again = inspect({ again: place })
    expect(again).toMatchObject({ element: user.element, chosen: place, kept: true })
    expect(user.kept).toBeUndefined()
    expect(again.revision).toBe(screen().revision)
  })

  it('says when another option had to be taken', async () => {
    await start('android')
    const login = inspect({ x: 540, y: 1180 })
    // The words find it still, but are not alone any more
    const words = optionOf(login, 'spoken')
    expect(inspect({ element: login.element }).kept).toBeUndefined()
    fake.show(fixture('and-login').replace('resource-id="login-button"', 'resource-id="log-in"'))
    await refresh()
    expect(inspect({ again: words })).toMatchObject({ kept: true })
    inspect({ element: login.element })
    fake.show(fixture('and-login'))
    await refresh()
    const again = inspect({ again: optionOf(login, 'place') })
    expect(again.options[again.chosen].way).toBe('place')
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

  it('takes only the element itself for a step that asks what is on, or what it says', async () => {
    await start('android', 'and-catalog')
    for (const [pick, hint] of [
      ['repickEnabled', 'notOnOff'],
      ['repickText', 'notOnlyThis']
    ] as const) {
      setPhonePick(pick)
      const button = inspect({ x: 860, y: 200 })
      // It finds the words in the button
      expect(await use(button, 'repick', optionOf(button, 'text', 'Sort'))).toEqual(
        pick === 'repickText' && !screen().elements[button.element].hasText
          ? { hint: 'noText' }
          : { hint }
      )
    }
    expect(sent('recorder-picked')).toEqual([])
  })

  it('takes no option for a check of a text that could read another one', async () => {
    await start('android')
    const box = 'bounds="[0,0][300,90]"'
    const text = (id: string, words: string, inside = ''): string =>
      `<android.widget.TextView class="android.widget.TextView" resource-id="${id}" text="${words}" ${box}>${inside}</android.widget.TextView>`
    fake.show(
      `<hierarchy width="1080" height="2400">${text('sum', '9', text('note', 'a'))}</hierarchy>`
    )
    await refresh()
    setPhonePick('repickText')
    const sum = inspect({ element: 0 })
    expect(await use(sum, 'repick', optionOf(sum, 'id', 'note'))).toEqual({ hint: 'notOnlyThis' })
    expect(sent('recorder-picked')).toEqual([])
    await use(sum, 'repick', optionOf(sum, 'id', 'sum'))
    expect(sent('recorder-picked')).toHaveLength(1)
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

it('does nothing in a web page', async () => {
  await start('android')
  const web = 'class="android.webkit.WebView" bounds="[0,0][900,900]"'
  fake.show(`<hierarchy width="1080" height="2400"><android.webkit.WebView ${web}/></hierarchy>`)
  await refresh()
  const page = inspect({ element: 0 })
  expect(page).toMatchObject({ webView: true, options: [] })
  expect(await use(page, 'tap', 0)).toEqual({ hint: 'webView' })
})

describe('a text in a button of Android', () => {
  it('says that a tap there is for what is around it, and one of its own is for itself', async () => {
    await start('android')
    fake.show(
      `<hierarchy width="1080" height="2400"><a class="android.view.View" resource-id="pay" clickable="true" bounds="[0,0][900,200]"><b class="android.view.View" bounds="[10,10][890,190]"><c class="android.widget.TextView" text="Pay" bounds="[100,50][400,150]"/><c class="android.widget.TextView" text="now" bounds="[410,50][800,150]"/></b></a><c class="android.widget.TextView" text="Total" bounds="[0,500][900,600]"/></hierarchy>`
    )
    await refresh()
    const text = inspect({ element: 2 })
    expect(text).toMatchObject({ name: 'Pay', tapsAround: true, hasAround: true })
    expect(await use(text, 'tap')).toEqual({ hint: 'nothingHere' })
    const between = inspect({ around: 2 })
    expect(between).toMatchObject({ element: 1, tapsAround: true })
    const button = inspect({ around: 1 })
    expect(button).toMatchObject({ element: 0, tapsAround: false })
    expect(await use(button, 'tap')).toEqual({})
    expect(inspect({ element: 4 }).tapsAround).toBe(false)
  })
})

describe('a password', () => {
  const SECRET = 'canary-4711x'
  const view = (tag: string, attributes: string, inside = ''): string =>
    `<${tag} class="${tag}" enabled="true" ${attributes}>${inside}</${tag}>`
  const showViews = async (...views: string[]): Promise<void> => {
    fake.show(`<hierarchy width="1080" height="2400">${views.join('')}</hierarchy>`)
    await refresh()
  }

  it('stays one in a field that only its placeholder names, and that shows it now', async () => {
    await start('android')
    const field = (attributes: string): string =>
      view(
        'android.widget.EditText',
        `hint="Secret word" bounds="[0,0][900,90]" clickable="true" ${attributes}`
      )
    await showViews(field('password="true" text="••••"'))
    // Typed on the phone itself
    await showViews(field(`password="false" text="${SECRET}"`))
    const shown = inspect({ element: 0 })
    expect(shown.text).toBeNull()
    expect(await use(shown, 'tap')).toEqual({ field: { name: 'Secret word', secret: true } })
    await actOnPhone(screen().revision, { kind: 'type', text: 'another' })
    expect(steps()).toMatchObject([{ kind: 'type', text: '', secret: true }])
  })

  describe('that is shown already when Raider first sees its field', () => {
    const field = view(
      'android.widget.EditText',
      `resource-id="com.android.settings:id/password" content-desc="Password*, *required" bounds="[0,0][900,90]" clickable="true" password="false" text="${SECRET}"`
    )
    const copy = view('android.widget.TextView', `text="${SECRET}" bounds="[0,200][900,290]"`)

    it('is in no answer, check or step', async () => {
      await start('android')
      await showViews(field, copy)
      const { revision, elements } = screen()
      elements.forEach((_element, element) => {
        inspect({ element })
        keep(phoneAttributes(revision, element))
      })
      keep(phoneTree(revision))
      expect(searchOnPhone(revision, SECRET)).toEqual([])
      await use(inspect({ element: 0 }), 'check')
      expect(labels()).not.toContain('Check its value is…')
      await use(inspect({ element: 1 }), 'check')
      expect(labels().join()).not.toContain(SECRET)
      expect(await use(inspect({ element: 0 }), 'tap')).toMatchObject({ field: { secret: true } })
      await actOnPhone(screen().revision, { kind: 'type', text: 'another' })
      expect(steps().at(-1)).toMatchObject({ kind: 'type', text: '', secret: true })
      const all = JSON.stringify([answers, mocks.send.mock.calls, mocks.warn.mock.calls])
      expect(all).not.toContain(SECRET)
    })

    it('stays hidden on the next screen, where that field is not', async () => {
      await start('android')
      await showViews(field)
      await showViews(copy)
      expect(inspect({ element: 0 }).text).toBeNull()
      expect(searchOnPhone(screen().revision, SECRET)).toEqual([])
    })
  })

  it('hides what a field showed later on the next screen too', async () => {
    await start('android')
    const field = (attributes: string): string =>
      view('android.widget.EditText', `resource-id="answer" bounds="[0,0][900,90]" ${attributes}`)
    await showViews(field('password="true" text="••••"'))
    await showViews(field(`password="false" text="${SECRET}"`))
    await showViews(view('android.widget.TextView', `text="${SECRET}" bounds="[0,200][900,290]"`))
    expect(inspect({ element: 0 }).text).toBeNull()
  })

  it('is not what the next field in its place holds', async () => {
    await start('android')
    const field = (attributes: string): string =>
      view(
        'android.widget.EditText',
        `hint="Type here" bounds="[0,0][900,90]" clickable="true" ${attributes}`
      )
    await showViews(field('resource-id="password" password="true" text="••••"'))
    await showViews(field('resource-id="city" password="false" text=""'))
    expect(await use(inspect({ element: 0 }), 'tap')).toMatchObject({ field: { secret: false } })
    await actOnPhone(screen().revision, { kind: 'type', text: 'Paris' })
    expect(steps()).toMatchObject([{ kind: 'type', text: 'Paris' }])
  })

  it('is not in the name of its field', async () => {
    await start('ios')
    const xml = fixture('ios-login').replace(
      /<XCUIElementTypeSecureTextField [^>]*\/>/,
      `<XCUIElementTypeTextField name="password-input" value="k9z" enabled="true" visible="true" accessible="true" x="26" y="336" width="350" height="50"><XCUIElementTypeStaticText label="k9z" value="k9z" enabled="true" visible="true" x="26" y="346" width="90" height="20"/></XCUIElementTypeTextField>`
    )
    fake.show(xml)
    await refresh()
    expect(xml).toContain('k9z')
    const field = inspect(PASSWORD)
    expect(field).toMatchObject({ kind: 'field', text: null })
    expect(await use(field, 'tap')).toEqual({ field: { name: '', secret: true } })
  })

  it('is not in the step for the button around a text', async () => {
    await start('ios')
    await use(inspect(PASSWORD), 'tap')
    await actOnPhone(screen().revision, { kind: 'type', text: SECRET })
    fake.show(
      `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="402" height="874"><XCUIElementTypeButton label="Use ${SECRET}" enabled="true" visible="true" accessible="true" x="0" y="100" width="300" height="60"><XCUIElementTypeStaticText name="open" label="Open" enabled="true" visible="true" x="20" y="110" width="50" height="20"/></XCUIElementTypeButton></XCUIElementTypeApplication></AppiumAUT>`
    )
    await refresh()
    const text = phoneTree(screen().revision).findIndex(({ name }) => name === 'Open')
    await use(inspect({ element: text }), 'check')
    click('Check it is enabled')
    expect(sent('add-assertion-step')).toHaveLength(1)
    expect(JSON.stringify(sent('add-assertion-step'))).not.toContain(SECRET)
  })

  it('is hidden as soon as it is known, on the same screen too', async () => {
    await start('android')
    const { revision } = screen()
    const [name] = phoneTree(revision).flatMap(({ name: words }) =>
      words && words.length >= 8 ? [words] : []
    )
    const has = (): boolean => phoneTree(revision).some((row) => row.name === name)
    expect(has()).toBe(true)
    expect(searchOnPhone(revision, name)).not.toEqual([])
    await use(inspect({ x: 500, y: 980 }), 'tap')
    // Typed, and then nothing can be read of the phone
    fake.answer = ({ path }): unknown => {
      if (path === '/source' || path === '/screenshot') throw new Error('no answer')
      return undefined
    }
    await actOnPhone(revision, { kind: 'type', text: name })
    expect(screen().revision).toBe(revision)
    expect(has()).toBe(false)
    // What Search looks in was made before
    expect(searchOnPhone(revision, name)).toEqual([])
  })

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

describe('a password in what the normal recorder records', () => {
  const PW = 'qzx7Wolf99'
  const ios = (...inner: string[]): string =>
    `<AppiumAUT><XCUIElementTypeApplication name="A" label="A" visible="true" x="0" y="0" width="400" height="800">${inner.join('')}</XCUIElementTypeApplication></AppiumAUT>`
  const element = (tag: string, attributes: string, y: number, inside = ''): string =>
    `<XCUIElementType${tag} ${attributes} enabled="true" visible="true" accessible="true" x="20" y="${y}" width="300" height="40">${inside}</XCUIElementType${tag}>`
  const field = (attributes: string): string =>
    element('TextField', `value="${PW}" ${attributes}`, 50)
  const known = field('name="login-password" label="Password"')
  const android = (...inner: string[]): string =>
    `<hierarchy width="400" height="800">${inner.join('')}</hierarchy>`
  const edit = (attributes: string, inside = ''): string =>
    `<a class="android.widget.EditText" text="${PW}" clickable="true" password="false" bounds="[0,0][400,60]" ${attributes}>${inside}</a>`
  const button = (attributes: string): string =>
    `<a class="android.widget.Button" clickable="true" bounds="[0,300][400,360]" ${attributes}/>`
  const begin = async (os: 'ios' | 'android', xml: string): Promise<void> => {
    await start(os)
    fake.answer = ({ path }): unknown => (path === '/source' ? xml : undefined)
    fake.show(xml)
    await refresh()
    mocks.send.mockClear()
  }
  const tapAt = async (x: number, y: number): Promise<MobileActionResult> =>
    keep(await actOnPhone(now, { kind: 'tap', x, y }))
  // The screen is not sent again, so what was sent of it is counted here
  let now = 0
  const leaks = (): boolean =>
    JSON.stringify([answers, mocks.send.mock.calls, mocks.warn.mock.calls]).includes(PW)

  it.each([
    [
      'whose label is its content',
      'ios',
      ios(field(`name="${PW}" label="${PW}" placeholderValue="Enter password"`))
    ],
    [
      'whose label has its content in it',
      'ios',
      ios(field(`name="Password, ${PW}" label="Password, ${PW}"`))
    ],
    [
      'with it as the content description',
      'android',
      android(edit(`resource-id="password" content-desc="${PW}"`))
    ]
  ] as const)('is not in the name or step of a field %s', async (_what, os, xml) => {
    await begin(os, xml)
    now = 2
    expect(await tapAt(100, 45 + 10)).toMatchObject({ field: { secret: true } })
    await actOnPhone(now, { kind: 'type', text: 'other' })
    expect(steps()).toMatchObject([{ kind: 'type', text: '', secret: true }])
    expect(leaks()).toBe(false)
  })

  it.each([
    ['a copy', 'ios', ios(known, element('StaticText', `name="${PW}" label="${PW}"`, 300))],
    ['a card', 'ios', ios(known, element('Other', `name="Uses ${PW}" label="Uses ${PW}"`, 300))],
    ['a button', 'android', android(edit('resource-id="password"'), button(`text="Copy ${PW}"`))],
    [
      'a list',
      'android',
      android(edit('resource-id="password"'), button(`text="Copy ${PW}" scrollable="true"`))
    ]
  ] as const)('is not in the step for %s, which still has a name', async (what, os, xml) => {
    await begin(os, xml)
    now = 2
    if (what === 'a list') {
      await actOnPhone(now, { kind: 'swipe', fromX: 50, fromY: 350, toX: 50, toY: 310 })
    } else await tapAt(100, 320)
    expect(steps()).toHaveLength(1)
    if (what !== 'a list') {
      expect(describeStepEnglish(steps()[0])).toBe('Tap an area without a name')
    }
    expect(leaks()).toBe(false)
  })

  it('is in no check for a copy, nor in the element that a step gets', async () => {
    await begin('android', android(edit('resource-id="password"'), button(`text="Copy ${PW}"`)))
    now = 2
    setPhonePick('assert')
    await tapAt(100, 320)
    expect(labels()).not.toContain('Check its text is exactly…')
    click('Check it is enabled')
    setPhonePick('repick')
    await tapAt(100, 320)
    expect(sent('add-assertion-step')).toHaveLength(1)
    expect(sent('recorder-picked')).toHaveLength(2)
    expect(leaks()).toBe(false)
  })

  it('is not offered to check in what its field is in, however short it is', async () => {
    const card = `<card class="android.view.View" clickable="true" text="Uses k9z now" bounds="[0,0][400,200]">${edit('resource-id="password"').replace(PW, 'k9z')}</card>`
    await begin('android', android(card))
    now = 2
    setPhonePick('assert')
    await tapAt(100, 150)
    expect(labels()).toContain('Check it is visible')
    click('Check its text is exactly…')
    expect(JSON.stringify(sent('add-assertion-step'))).not.toContain('k9z')
    expect(labels()).toContain('Some checks are left out: there could be a password')
  })

  describe("a field's own caption and buttons in it", () => {
    const compose = (state: string, eye: string): string =>
      android(
        `<field class="android.widget.EditText" clickable="true" bounds="[0,0][400,60]" ${state}><caption class="android.widget.TextView" text="Password" bounds="[10,0][100,20]"/><eye class="android.view.View" content-desc="${eye}" clickable="true" bounds="[340,0][400,60]"/></field>`
      )

    it.each([
      ['before', 'password="true" text="••••"', 'Show password'],
      ['while', `password="false" text="${PW}"`, 'Hide password']
    ])('name the steps on Android %s it is shown', async (_when, state, eye) => {
      await begin('android', compose(state, eye))
      now = 2
      expect(await tapAt(100, 40)).toMatchObject({ field: { name: 'Password', secret: true } })
      await actOnPhone(now, { kind: 'type', text: 'other' })
      now = 3
      await tapAt(370, 30)
      expect(steps()).toMatchObject([
        { kind: 'type', text: '', secret: true, element: { label: 'Password' } },
        {
          kind: 'click',
          element: { label: eye, locator: { by: 'accessibilityId', value: eye } }
        }
      ])
      expect(leaks()).toBe(false)
    })

    it('name the button that empties the field on an iPhone', async () => {
      const clear =
        '<XCUIElementTypeButton name="Clear text" label="Clear text" enabled="true" visible="true" accessible="true" x="290" y="55" width="30" height="30"/>'
      const text = `<XCUIElementTypeStaticText name="${PW}" label="${PW}" enabled="true" visible="true" accessible="true" x="20" y="50" width="200" height="40"/>`
      await begin(
        'ios',
        ios(
          element(
            'TextField',
            `value="${PW}" name="login-password" label="Password"`,
            50,
            text + clear
          )
        )
      )
      now = 2
      await tapAt(305, 70)
      expect(steps()).toMatchObject([{ kind: 'click', element: { label: 'Clear text' } }])
      expect(leaks()).toBe(false)
    })

    it('leave out a text or button that has the password in it, and any other text', async () => {
      const word = (tag: string, words: string, y: number): string =>
        `<${tag} class="android.widget.${tag}" text="${words}" clickable="true" bounds="[0,${y}][90,${y + 9}]"/>`
      const words = [
        word('Button', `Copy ${PW}`, 10),
        word('TextView', 'Something else', 20),
        word('EditText', 'Typed here', 30)
      ]
      await begin('android', android(edit('resource-id="password"', words.join(''))))
      const names = phoneTree(2).map(({ name }) => name)
      expect(names.slice(1, 3)).toEqual([null, null])
      expect(keep(inspectOnPhone(2, { element: 3 }))).toMatchObject({ text: null })
      expect(leaks()).toBe(false)
    })
  })

  it('leaves ids and other words usable when it is a common word', async () => {
    const link = (id: string, label: string, y: number): string =>
      element('Button', `name="${id}" label="${label}"`, y)
    const shown = known.replace(PW, 'password')
    await begin(
      'ios',
      ios(shown, link('password-help', 'Password help', 300), link('Log in', 'Log in', 400))
    )
    now = 2
    await tapAt(100, 320)
    now = 3
    await tapAt(100, 420)
    now = 4
    expect(await tapAt(100, 70)).toEqual({ field: { name: 'Password', secret: true }, revision: 4 })
    expect(steps()).toMatchObject([
      { element: { label: 'Password help', locator: { value: 'password-help' } } },
      { element: { label: 'Log in' } }
    ])
  })
})
