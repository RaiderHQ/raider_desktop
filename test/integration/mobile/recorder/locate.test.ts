// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locator } from '../../../../src/shared/types/step'
import { elementAt } from '../../../../src/shared/types/mobileScreen'
import { mobileQuery } from '../../../../src/shared/mobileLocators'
import { locate, looksGeneratedNative } from '../../../../src/main/handlers/mobile/recorder/locate'
import { Phone } from '../../../../src/main/handlers/mobile/recorder/phone'
import { DEMO, fixture, startFakeAppium, type FakeAppium } from '../../../helpers/fakeAppium'

let fake: FakeAppium
let phone: Phone

const start = async (os: 'ios' | 'android', first?: string): Promise<void> => {
  fake = await startFakeAppium(os, { first })
  process.defaultApp = true
  vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(fake.port))
  phone = await Phone.open(os, { platformName: os })
}
afterEach(async () => {
  await fake.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
})

const locatorAt = async (
  x: number,
  y: number,
  purpose: 'tap' | 'check' = 'tap'
): Promise<Locator | undefined | null> => {
  const tree = await phone.settledTree()
  const node = elementAt(tree.nodes, x, y, purpose)
  return node && (await locate(tree, node, phone))?.target.locator
}

describe('on iOS', () => {
  it('goes by the id, though a text with one is there twice', async () => {
    await start('ios', 'ios-catalog')
    expect(await locatorAt(100, 222)).toEqual({ by: 'accessibilityId', value: 'product-item-1' })
    // The outer of the two has the id
    expect(await locatorAt(100, 222, 'check')).toEqual({
      by: 'accessibilityId',
      value: 'product-title-1'
    })
  })

  it('goes by the words when there is no id, and never by words that are elsewhere too', async () => {
    await start('ios')
    expect(await locatorAt(100, 242, 'check')).toEqual({ by: 'mobileText', text: 'Username' })
    // "Login" is the title, the heading and the button
    const heading = await locatorAt(40, 150, 'check')
    expect(heading).toMatchObject({ by: 'xpath' })
    expect(await locatorAt(200, 440)).toEqual({ by: 'accessibilityId', value: 'login-button' })
  })

  it('adds the type when the words alone are on two kinds of element', async () => {
    await start('ios')
    fake.show(
      fixture('ios-login')
        .replace('</AppiumAUT>', '</AppiumAUT>')
        .replace(
          /(<XCUIElementTypeButton name="BackButton")/,
          '<XCUIElementTypeOther label="Cart" name="Cart" accessible="false" visible="true" enabled="true" x="1" y="1" width="9" height="9" traits=""/>$1'
        )
        .replace('name="BackButton"', 'name="Cart"')
    )
    expect(await locatorAt(50, 80)).toEqual({
      by: 'mobileText',
      text: 'Cart',
      type: 'XCUIElementTypeButton'
    })
  })
})

describe('on Android', () => {
  it('goes by what screen readers say, then by the id, then by the words', async () => {
    await start('android')
    expect(await locatorAt(500, 730)).toEqual({ by: 'accessibilityId', value: 'Username input' })
    expect(await locatorAt(200, 1520, 'check')).toEqual({
      by: 'resourceId',
      value: 'test-username-1'
    })
    expect(await locatorAt(200, 630, 'check')).toEqual({ by: 'mobileText', text: 'Username' })
  })

  it("keeps a package's id for the driver's own strategy", async () => {
    await start('android', 'and-alert')
    const locator = await locatorAt(900, 1370)
    expect(locator).toEqual({ by: 'resourceId', value: 'android:id/button1' })
    const target = { strategy: 'xpath', value: '', os: 'android', locator } as const
    expect(mobileQuery({ ...target, locator: locator! })).toEqual({
      using: 'id',
      value: 'android:id/button1'
    })
  })
})

describe('without a name', () => {
  beforeEach(() => start('android'))

  it('goes by its place, from the nearest id', async () => {
    fake.show(
      fixture('and-login')
        .replace('content-desc="Login"', 'content-desc=""')
        .replace('resource-id="login-button"', '')
    )
    const locator = await locatorAt(200, 1150)
    expect(locator).toEqual({
      by: 'xpath',
      value: expect.stringMatching(/^\/\/\*\[@resource-id="login-screen"\]\/android\..*\[\d+\]$/)
    })
  })

  it('says so when the screen is another one by now', async () => {
    const tree = await phone.settledTree()
    fake.show(fixture('and-alert'))
    const node = elementAt(tree.nodes, 500, 1180, 'tap')!
    expect(await locate(tree, node, phone)).toBeNull()
  })
})

describe('ids that change', () => {
  it.each([
    ['0x7f8a1c2d', true],
    ['3F2504E0-4F89-11D3-9A0C-0305E82C3301', true],
    ['cell-64f1c0ab39d2e7', true],
    ['_TtGC7SwiftUI14_UIHostingView', true],
    ['row-1735430400', true],
    ['product-item-1', false],
    ['color-000000', false],
    ['tab-shop', false],
    ['com.shop:id/feedback', false],
    ['accessed-decade', false]
  ])('%s: %s', (id, generated) => {
    expect(looksGeneratedNative(id)).toBe(generated)
  })
})

describe('what is typed', () => {
  it("is always marked for Appium to leave it out of its log, and the session's end is sent", async () => {
    await start('ios')
    const field = await phone.find({
      strategy: 'xpath',
      value: '',
      os: 'ios',
      locator: { by: 'accessibilityId', value: 'password-input' }
    })
    await phone.type(field, DEMO.password)
    const typing = fake.received.filter(({ body }) => 'text' in body)
    expect(typing).toHaveLength(1)
    expect(typing[0].sensitive).toBe(true)
    await phone.close()
    expect(fake.sessions).toBe(0)
  })
})
