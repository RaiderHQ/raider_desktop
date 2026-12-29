// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { elementAt } from '../../../../src/shared/types/mobileScreen'
import {
  controlOf,
  readTree,
  tapsAnother,
  type TreeNode
} from '../../../../src/main/handlers/mobile/recorder/tree'
import { parseXml, XmlError } from '../../../../src/main/handlers/mobile/recorder/xml'
import { fixture } from '../../../helpers/fakeAppium'

describe('parseXml', () => {
  it('reads elements, attributes and characters', () => {
    const xml = `<?xml version='1.0'?><!-- <x> --><a b="1 &lt; 2 &amp;&#10;&#x1F600;" c='"'><b/><d.e-f x = "" ></d.e-f></a>`
    const root = parseXml(xml)
    expect({ ...root.attributes }).toEqual({ b: '1 < 2 &\n😀', c: '"' })
    expect(root.children.map(({ tag }) => tag)).toEqual(['b', 'd.e-f'])
  })

  it('knows no entity but the five of XML, and refuses a document type', () => {
    expect(parseXml('<a b="&xxe; &nbsp; &#x110000;"/>').attributes.b).toBe(
      '&xxe; &nbsp; &#x110000;'
    )
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a/>')).toThrow(
      XmlError
    )
  })

  it.each([
    ['cut off', '<a><b'],
    ['not closed', '<a><b></a>'],
    ['never closed', '<a>'],
    ['two roots', '<a/><b/>'],
    ['nothing', ''],
    ['no quotes', '<a b=1/>'],
    ['cut off in a value', '<a b="1'],
    ['too many', `<a>${'<b/>'.repeat(20_001)}</a>`]
  ])('refuses text that is %s', (_why, xml) => {
    expect(() => parseXml(xml)).toThrow(XmlError)
  })

  const nested = (depth: number): string => '<a>'.repeat(depth) + '</a>'.repeat(depth)
  const wide = (count: number): string =>
    `<a ${Array.from({ length: count }, (_, i) => `b${i}="1"`).join(' ')}/>`

  it('reads no deeper, wider or longer than a screen can be', () => {
    expect(() => parseXml(nested(400))).not.toThrow()
    expect(() => parseXml(nested(401))).toThrow('too deep')
    expect(() => parseXml(wide(100))).not.toThrow()
    expect(() => parseXml(wide(101))).toThrow('too many attributes')
    expect(() => parseXml(`<a>${'<b/>'.repeat(19_999)}</a>`)).not.toThrow()
    expect(() => parseXml(`<a>${'<b/>'.repeat(20_000)}</a>`)).toThrow('too many elements')
    expect(() => parseXml(`<a>${' '.repeat(20 * 1024 * 1024)}</a>`)).toThrow('too long')
  })

  it('takes no longer for text made to be slow', () => {
    const started = Date.now()
    for (const part of ['<', '<a ', '<a b="', '&', '<!--', '<a b="&#', ' =']) {
      expect(() => parseXml(part.repeat(200_000))).toThrow()
    }
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('has no names of its own', () => {
    expect(parseXml('<a __proto__="x" constructor="y"/>').attributes.constructor).toBe('y')
    expect(parseXml('<a/>').attributes.constructor).toBeUndefined()
  })
})

describe('what takes the tap in the middle of an element', () => {
  const SCREENS = [
    'and-alert',
    'and-catalog',
    'and-catalog-landscape',
    'and-detail',
    'and-detail-landscape',
    'and-login',
    'ios-catalog',
    'ios-detail',
    'ios-login',
    'ios-login-typed'
  ]

  it.each(SCREENS)('is every button, row, card, tab and field itself (%s)', (name) => {
    const tree = readTree(fixture(name), name.startsWith('ios') ? 'ios' : 'android')
    const meant = new Set<TreeNode>()
    for (let x = 2; x < 2400; x += name.startsWith('ios') ? 4 : 12) {
      for (let y = 2; y < 2400; y += name.startsWith('ios') ? 4 : 12) {
        const node = elementAt(tree.nodes, x, y, 'tap')
        if (node && (node.tappable || node.field)) meant.add(node)
      }
    }
    expect(meant.size).toBeGreaterThan(0)
    const refused = [...meant].filter((node) => tapsAnother(tree, node))
    // Its keyboard itself, between the keys, and nothing else
    const keyboard = name === 'ios-login-typed' ? [{ x: 0, y: 573, width: 402, height: 301 }] : []
    expect(refused.map(({ rect }) => rect)).toEqual(keyboard)
  })

  const android = (inside: string, attributes = 'clickable="true"', type = 'a.Card'): boolean => {
    const tree = readTree(
      `<hierarchy width="100" height="100"><a.Card class="${type}" ${attributes} bounds="[0,0][100,100]">${inside}</a.Card></hierarchy>`,
      'android'
    )
    return tapsAnother(tree, tree.nodes[0])
  }
  const button = (bounds: string, clickable = true): string =>
    `<a.Button class="a.Button" clickable="${clickable}" bounds="${bounds}"/>`

  it("is a button inside Android's card, unless it is beside the middle", () => {
    expect(android(button('[40,40][60,60]'))).toBe(true)
    expect(android(button('[40,40][60,60]', false))).toBe(false)
    expect(android(button('[70,70][90,90]'))).toBe(false)
    expect(android(button('[40,40][60,60]'), 'clickable="false"')).toBe(true)
    expect(android(button('[40,40][60,60]', false), 'clickable="false"')).toBe(false)
    // A field is typed into, not tapped
    expect(android(button('[40,40][60,60]'), '', 'android.widget.EditText')).toBe(false)
  })

  const ios = (card: string, inside: string): boolean => {
    const tree = readTree(
      `<AppiumAUT><XCUIElementTypeOther visible="true" ${card} x="0" y="0" width="100" height="100">${inside}</XCUIElementTypeOther></AppiumAUT>`,
      'ios'
    )
    return tapsAnother(tree, tree.nodes[0])
  }
  const inMiddle = (type: string, traits: string): string =>
    `<XCUIElementType${type} label="Hi" visible="true" accessible="true" traits="${traits}" x="40" y="40" width="20" height="20"/>`

  it("is an iPhone's card with words in the middle, but not one with a button there", () => {
    for (const card of ['accessible="true"', 'accessible="false"']) {
      expect(ios(card, inMiddle('StaticText', 'StaticText'))).toBe(false)
      expect(ios(card, inMiddle('Image', 'Image'))).toBe(false)
    }
    expect(ios('accessible="false"', inMiddle('Button', 'Button'))).toBe(true)
    expect(ios('accessible="false"', inMiddle('StaticText', 'Link'))).toBe(true)
    expect(ios('accessible="false"', inMiddle('Other', ''))).toBe(true)
  })
})

describe('the button that words are in', () => {
  const control = (bounds: string): string | undefined => {
    const tree = readTree(
      `<hierarchy width="100" height="100"><a.Card class="a.Card" resource-id="card" clickable="true" bounds="${bounds}"><a.Text class="a.Text" text="Hi" bounds="[10,10][20,20]"/></a.Card></hierarchy>`,
      'android'
    )
    const words = tree.nodes.find(({ attributes }) => attributes.text === 'Hi')!
    return controlOf(tree, words)?.attributes['resource-id']
  }

  it('is what takes the tap around them, but not what covers most of the screen', () => {
    expect(control('[0,0][100,40]')).toBe('card')
    expect(control('[0,0][100,90]')).toBeUndefined()
  })
})

describe('the element under a click', () => {
  const at = (
    name: string,
    x: number,
    y: number,
    purpose: 'tap' | 'check' = 'tap'
  ): TreeNode | null => {
    const { nodes } = readTree(fixture(name), name.startsWith('ios') ? 'ios' : 'android')
    return elementAt(nodes, x, y, purpose)
  }

  it('has the size of the screen', () => {
    expect(readTree(fixture('ios-login'), 'ios')).toMatchObject({ width: 402, height: 874 })
    expect(readTree(fixture('and-login'), 'android')).toMatchObject({ width: 1080, height: 2400 })
  })

  it('is the button for a tap on its words, and the words for a check', () => {
    // The title of the first product
    expect(at('ios-catalog', 100, 222)?.accessibilityId).toBe('product-item-1')
    expect(at('ios-catalog', 100, 222, 'check')?.accessibilityId).toBe('product-title-1')
    expect(at('and-catalog', 200, 590)?.resourceId).toBe('product-item-1')
    expect(at('and-catalog', 200, 590, 'check')?.resourceId).toBe('product-title-1')
  })

  it('is the smallest one where nothing reacts to taps', () => {
    expect(at('and-login', 200, 630)?.text).toBe('Username')
  })

  it('knows fields, passwords and keys', () => {
    expect(at('ios-login', 100, 270)).toMatchObject({ field: true, secret: false })
    // A password's dots go nowhere
    expect(at('ios-login-typed', 100, 360)).toMatchObject({ field: true, secret: true, text: '' })
    expect(at('and-login', 200, 950)).toMatchObject({ field: true, secret: true, text: '' })
    expect(at('ios-login-typed', 200, 650)).toMatchObject({ key: true })
  })

  it('is never something that is covered', () => {
    // The keyboard lies on top of the list of test users
    expect(at('ios-login-typed', 100, 565)?.accessibilityId).not.toBe('test-user-1')
  })

  it('is nothing outside the screen', () => {
    expect(at('ios-login', 500, 100)).toBeNull()
  })
})
