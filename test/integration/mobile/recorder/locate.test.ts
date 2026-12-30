// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Locator } from '../../../../src/shared/types/step'
import { elementAt } from '../../../../src/shared/types/mobileScreen'
import { mobileQuery } from '../../../../src/shared/mobileLocators'
import {
  fieldSigns,
  locate,
  looksGeneratedNative,
  nameOf,
  type LivePhone
} from '../../../../src/main/handlers/mobile/recorder/locate'
import { Phone } from '../../../../src/main/handlers/mobile/recorder/phone'
import {
  readTree,
  sameRect,
  type TreeNode
} from '../../../../src/main/handlers/mobile/recorder/tree'
import { WebDriverError } from '../../../../src/main/handlers/mobile/recorder/webdriver'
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
  const tree = (await phone.screen()).tree!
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
  it('goes by the id, then by what screen readers say, then by the words', async () => {
    await start('android')
    expect(await locatorAt(500, 730)).toEqual({ by: 'resourceId', value: 'username-input' })
    fake.show(fixture('and-login').replace('resource-id="username-input"', 'resource-id=""'))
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
    const tree = (await phone.screen()).tree!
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

describe('against a phone that answers as told', () => {
  const view = (attributes: string, inside = '', tag = 'android.view.View'): string =>
    `<${tag} class="${tag}" bounds="[0,0][100,50]" ${attributes}>${inside}</${tag}>`
  const screenOf = (...views: string[]): string =>
    `<hierarchy width="1000" height="2000">${view('', views.join(''))}</hierarchy>`

  const locateIn = async (
    xml: string,
    pick: (node: TreeNode) => boolean,
    answers: Partial<LivePhone> = {}
  ): Promise<{ locator?: Locator | null; asked: string[] }> => {
    const tree = readTree(xml, 'android')
    const node = tree.nodes.find(pick)!
    const asked: string[] = []
    const located = await locate(tree, node, {
      findAll: async (query) => {
        asked.push(query.value)
        return answers.findAll ? answers.findAll(query) : ['e']
      },
      rect: answers.rect ?? (async (): Promise<TreeNode['rect']> => node.rect)
    })
    return { locator: located && located.target.locator, asked }
  }
  const save = view('resource-id="save" content-desc="Save it" text="Save"')
  const isSave = (node: TreeNode): boolean => node.resourceId === 'save'

  it('goes on to the next way when the phone refuses one', async () => {
    const { locator } = await locateIn(screenOf(save), isSave, {
      findAll: async ({ using }) => {
        if (using === '-android uiautomator') throw new WebDriverError('invalid selector', 'no')
        return ['e']
      }
    })
    expect(locator).toEqual({ by: 'accessibilityId', value: 'Save it' })
  })

  it.each([
    new WebDriverError('invalid session id', ''),
    new WebDriverError('timeout', ''),
    Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
  ])('stops at once when the phone is gone: %s', async (error) => {
    const findAll = vi.fn(async () => {
      throw error
    })
    await expect(locateIn(screenOf(save), isSave, { findAll })).rejects.toBe(error)
    expect(findAll).toHaveBeenCalledTimes(1)
  })

  it('does not take an element that is in another place', async () => {
    const { locator } = await locateIn(screenOf(save), isSave, {
      rect: async () => ({ x: 0, y: 4, width: 100, height: 50 })
    })
    expect(locator).toBeNull()
  })

  it('does not take a way that finds many, however alike they are', async () => {
    const { locator } = await locateIn(screenOf(save), isSave, {
      findAll: async ({ using }) =>
        using === '-android uiautomator' ? Array.from({ length: 7 }, (_, i) => `${i}`) : ['e']
    })
    expect(locator).toMatchObject({ by: 'accessibilityId' })
  })

  it('skips ids that change', async () => {
    const xml = screenOf(view('resource-id="view-1735430400" text="Pay"'))
    const { locator } = await locateIn(xml, ({ text }) => text === 'Pay')
    expect(locator).toEqual({ by: 'mobileText', text: 'Pay' })
  })

  it("never goes by a field's content", async () => {
    const xml = screenOf(view('text="typed before"', '', 'android.widget.EditText'))
    const { locator, asked } = await locateIn(xml, ({ field }) => field)
    expect(locator).toMatchObject({ by: 'xpath' })
    expect(asked.join()).not.toContain('typed before')
  })

  it('never goes by the content of a password field, whatever kind it is', async () => {
    const xml = screenOf(view('text="hunter2" password="true"'))
    const { asked } = await locateIn(xml, ({ secret }) => secret)
    expect(asked.join()).not.toContain('hunter2')
  })

  it('writes a type XPath can read when the class is one inside another', async () => {
    const tab = (more: string): string =>
      `<a.B.Tab class="a.B$Tab" text="Two&#10;lines" bounds="${more}"/>`
    const label = view('text="Two&#10;lines"').replace('[0,0][100,50]', '[0,90][100,140]')
    const { asked } = await locateIn(
      screenOf(tab('[0,300][50,340]'), label),
      ({ tag }) => tag === 'a.B.Tab'
    )
    expect(asked[0]).toBe('//*[@class="a.B$Tab" and @text="Two\nlines"]')
  })

  describe('a view that reacts to taps and has no name', () => {
    const text = (words: string, bounds: string): string =>
      `<android.widget.TextView class="android.widget.TextView" text="${words}" bounds="${bounds}"/>`
    const card = (...inside: string[]): string => view('clickable="true"', inside.join(''))
    const isCard = ({ tappable }: TreeNode): boolean => tappable
    const inner = { x: 10, y: 10, width: 30, height: 10 }

    it('goes by the one text in it', async () => {
      const { locator } = await locateIn(screenOf(card(text('Pay', '[10,10][40,20]'))), isCard, {
        rect: async () => inner
      })
      expect(locator).toEqual({ by: 'mobileText', text: 'Pay' })
    })

    it.each([
      ['there are two', card(text('Pay', '[10,10][40,20]'), text('Now', '[10,30][40,40]'))],
      [
        'the text is elsewhere too',
        card(text('Pay', '[10,10][40,20]')) + text('Pay', '[0,900][9,950]')
      ],
      [
        'a smaller view in it takes the tap',
        card(card(text('Pay', '[10,10][40,20]')).replace('[0,0][100,50]', '[5,5][45,25]'))
      ],
      ['it is a list', view('clickable="true" scrollable="true"', text('Pay', '[10,10][40,20]'))]
    ])('goes by its place when %s', async (_why, xml) => {
      const { locator } = await locateIn(screenOf(xml), isCard)
      expect(locator).toMatchObject({ by: 'xpath' })
    })
  })

  it('asks the phone a few times only, however many elements fill one box', async () => {
    const many = Array.from({ length: 4000 }, (_, i) => view(`resource-id="r${i}" text="t${i}"`))
    const { locator, asked } = await locateIn(screenOf(...many), ({ parent }) => parent === null, {
      findAll: async ({ using }) => (using === 'xpath' ? ['e'] : [])
    })
    expect(asked.length).toBeLessThanOrEqual(13)
    expect(locator).toMatchObject({ by: 'xpath' })
  })
})

describe('sameRect', () => {
  const rect = { x: 10, y: 20, width: 30, height: 40 }
  it('allows for rounding, and looks at all four sides', () => {
    expect(sameRect(rect, { x: 11, y: 19, width: 31, height: 39 })).toBe(true)
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect(sameRect(rect, { ...rect, [side]: rect[side] + 2 })).toBe(false)
    }
  })
})

describe('the name of an element', () => {
  it('is cut after a whole word, and the locator stays as it is', () => {
    const words = 'Free returns within thirty days on everything that you order from this shop'
    const xml = `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><XCUIElementTypeStaticText name="${words}" label="${words}" x="0" y="0" width="9" height="9"/></XCUIElementTypeApplication></AppiumAUT>`
    const [, text] = readTree(xml, 'ios').nodes
    expect(nameOf(text)).toBe('Free returns within thirty days on everything that you…')
    expect(text.label).toBe(words)
  })
})

describe('what a field is known by again', () => {
  const signs = (names: string): Record<string, string> => {
    const field = `<android.widget.EditText class="android.widget.EditText" text="" ${names}
      clickable="true" enabled="true" displayed="true" bounds="[0,0][100,100]"/>`
    const tree = readTree(`<hierarchy width="100" height="200">${field}</hierarchy>`, 'android')
    return fieldSigns(tree, tree.nodes.find((node) => node.field)!)
  }

  it('has no label when that is only the placeholder', () => {
    expect(signs('hint="Type here"')).toEqual({ placeholder: 'Type here' })
    expect(signs('hint="Type here" content-desc="Password"')).toMatchObject({
      label: 'Password',
      placeholder: 'Type here'
    })
  })
})
