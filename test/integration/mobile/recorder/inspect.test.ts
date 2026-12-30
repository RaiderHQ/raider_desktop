// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { KnownSecrets } from '../../../../src/shared/fieldSecrecy'
import { canUse, type InspectedElement } from '../../../../src/shared/types/inspect'
import { rubyToFind } from '../../../../src/main/codegen/steps'
import {
  describeElement,
  elementAround,
  elementsAt,
  findsOnPhone,
  isBehindKeyboard,
  rawAttributes,
  search,
  searchTexts,
  treeRows
} from '../../../../src/main/handlers/mobile/recorder/inspect'
import {
  allFieldSigns,
  candidatesFor,
  fieldSigns,
  findAgain
} from '../../../../src/main/handlers/mobile/recorder/locate'
import { secrecyOf, seenFields } from '../../../../src/main/handlers/mobile/recorder/secrecy'
import {
  keyboardParts,
  readTree,
  type ScreenTree,
  type TreeNode
} from '../../../../src/main/handlers/mobile/recorder/tree'
import { DEMO, fixture } from '../../../helpers/fakeAppium'

type Os = 'ios' | 'android'
const osOf = (name: string): Os => (name.startsWith('ios') ? 'ios' : 'android')
const saved = (name: string): ScreenTree => readTree(fixture(name), osOf(name))

const nodeWith = (tree: ScreenTree, id: string): TreeNode =>
  tree.nodes.find(
    ({ accessibilityId, resourceId, visible }) =>
      visible && [accessibilityId, resourceId].includes(id)
  )!

const describeIn = (
  tree: ScreenTree,
  node: TreeNode,
  known = new KnownSecrets()
): Omit<InspectedElement, 'revision'> => describeElement(tree, node, secrecyOf(tree, known)).element

/** Everything that Inspect could send to the window of a screen */
function everything(
  tree: ScreenTree,
  known: KnownSecrets,
  seen?: Parameters<typeof secrecyOf>[2]
): string {
  const secrecy = secrecyOf(tree, known, seen)
  const elements = tree.nodes.map((node) => {
    const { element, candidates } = describeElement(tree, node, secrecy)
    return { element, targets: candidates.map(({ target }) => [target, rubyToFind(target)]) }
  })
  const attributes = tree.nodes.map((node) => rawAttributes(node, secrecy))
  return JSON.stringify([elements, attributes, treeRows(tree, secrecy), searchTexts(tree, secrecy)])
}

const view = (attributes: string, inside = '', tag = 'android.view.View'): string =>
  `<${tag} class="${tag}" ${attributes.includes('bounds=') ? '' : 'bounds="[0,0][100,50]"'} ${attributes}>${inside}</${tag}>`
const android = (...views: string[]): ScreenTree =>
  readTree(`<hierarchy width="1000" height="2000">${views.join('')}</hierarchy>`, 'android')

describe('what an element is', () => {
  it('is said in plain words', () => {
    const tree = saved('and-login')
    expect(describeIn(tree, nodeWith(tree, 'login-button'))).toMatchObject({
      kind: 'button',
      name: 'Login',
      enabled: true,
      visible: true,
      field: false,
      webView: false
    })
    expect(describeIn(tree, nodeWith(tree, 'username-input'))).toMatchObject({
      kind: 'field',
      field: true
    })
  })

  it.each([
    ['android.widget.Switch', '', 'switch'],
    ['android.view.View', 'checkable="true"', 'switch'],
    ['android.widget.ImageView', '', 'picture'],
    ['android.widget.ImageButton', '', 'button'],
    ['android.view.ViewGroup', 'clickable="true"', 'button'],
    ['android.view.ViewGroup', '', 'part'],
    ['android.widget.TextView', 'text="a"', 'text'],
    ['android.widget.EditText', '', 'field'],
    ['androidx.recyclerview.widget.RecyclerView', 'scrollable="true"', 'list']
  ])('is told from %s %s', (tag, attributes, kind) => {
    const tree = android(view(attributes, '', tag))
    expect(describeIn(tree, tree.nodes[0]).kind).toBe(kind)
  })

  it('says whether it is on only where something can be on or off', () => {
    const off = android(
      view(
        'clickable="false" enabled="false"',
        view('text="Pay" enabled="true"', '', 'android.widget.TextView')
      ),
      view('text="Hello" bounds="[0,900][100,950]"', '', 'android.widget.TextView')
    )
    // The words themselves are always on, which is not what anyone means
    expect(describeIn(off, off.nodes[1]).enabled).toBe(false)
    expect(describeIn(off, off.nodes[2]).enabled).toBeNull()
  })
})

describe('the id in the tree', () => {
  it('is none when an iPhone gives the words as one', () => {
    const tree = saved('ios-login')
    const rows = treeRows(tree, secrecyOf(tree, new KnownSecrets()))
    const words = tree.nodes.findIndex(
      ({ accessibilityId, attributes }) =>
        accessibilityId !== '' && accessibilityId === attributes.label
    )
    expect(rows[words]).toMatchObject({ name: tree.nodes[words].label, id: '' })
    expect(rows[tree.nodes.indexOf(nodeWith(tree, 'login-button'))].id).toBe('login-button')
  })
})

describe('the options', () => {
  it('has all ways with what each finds, and why some are not used', () => {
    const tree = android(
      view('resource-id="cart" content-desc="Cart, 2" text="Cart"'),
      view('text="Cart" bounds="[0,60][100,99]"', '', 'android.widget.TextView')
    )
    const { options, chosen } = describeIn(tree, tree.nodes[0])
    expect(options).toMatchObject([
      { way: 'id', rating: 'reliable', value: 'cart', finds: { count: 1, what: 'only' } },
      { way: 'spoken', rating: 'mayChange', value: 'Cart, 2', finds: { what: 'only' } },
      { way: 'text', rating: 'mayChange', value: 'Cart', finds: { count: 2, what: 'others' } },
      { way: 'typedText', type: 'View', value: 'Cart', finds: { what: 'only' } },
      { way: 'place', rating: 'fragile', finds: { count: 1, what: 'only' } }
    ])
    expect(chosen).toBe(0)
  })

  it('calls an id that changes fragile, and still starts with what the recorder uses', () => {
    const tree = android(view('resource-id="view-1735430400"'))
    const { options, chosen } = describeIn(tree, tree.nodes[0])
    expect(options.map(({ way, rating }) => [way, rating])).toEqual([
      ['place', 'fragile'],
      ['madeUp', 'fragile']
    ])
    expect(options[chosen].way).toBe('place')
  })

  it('tells what finds the element itself from what only fills the same space', () => {
    const tree = android(view('resource-id="outer"', view('resource-id="inner" text="Pay"')))
    const { options } = describeIn(tree, tree.nodes[0])
    const what = Object.fromEntries(options.map(({ value, finds }) => [value, finds.what]))
    expect(what).toMatchObject({ outer: 'only', inner: 'sameBox', Pay: 'sameBox' })
    expect(options.every(({ finds }) => canUse(finds))).toBe(true)
  })

  it('leaves the last word to the phone', () => {
    const tree = android(view('resource-id="outer"', view('resource-id="inner"')))
    const [node] = tree.nodes
    const [outer, inner] = candidatesFor(tree, node)
    expect(findsOnPhone(outer, node, { count: 1, element: 'e' }).what).toBe('only')
    expect(findsOnPhone(outer, node, { count: 2, element: 'e' }).what).toBe('sameBox')
    expect(findsOnPhone(inner, node, { count: 1, element: 'e' }).what).toBe('sameBox')
    expect(findsOnPhone(outer, node, { count: 1, element: null })).toEqual({
      count: 1,
      what: 'others'
    })
    expect(findsOnPhone(outer, node, { count: 0, element: null }).what).toBe('none')
    expect(findsOnPhone(outer, node, null).what).toBe('refused')
  })

  it('knows a text and its copy only while the phone finds both, and by the outer one', () => {
    const tree = saved('ios-login')
    const [outer, inner] = tree.nodes.filter(({ text }) => text.startsWith('Please login'))
    const words = candidatesFor(tree, outer).find(({ way }) => way === 'text')!
    const finds = (node: TreeNode, count: number): string =>
      findsOnPhone(words, node, { count, element: 'e' }).what
    expect([finds(outer, 2), finds(outer, 1), finds(outer, 3)]).toEqual([
      'twice',
      'sameBox',
      'sameBox'
    ])
    // The phone would read the outer one for it
    expect(finds(inner, 2)).toBe('sameBox')
  })

  it('has none in a web page, and says so', () => {
    const page = view('resource-id="page"', view('text="Buy"'), 'android.webkit.WebView')
    const tree = android(page)
    expect(describeIn(tree, tree.nodes[1])).toMatchObject({
      webView: true,
      options: [],
      chosen: -1
    })
  })

  it('keeps a place among very many, however full one box is', () => {
    const tree = android(
      view('', Array.from({ length: 300 }, (_, i) => view(`resource-id="r${i}"`)).join(''))
    )
    const { options } = describeIn(tree, tree.nodes[0])
    expect(options).toHaveLength(20)
    expect(options.at(-1)?.way).toBe('place')
  })
})

describe('what is meant at a point', () => {
  it('is what a tap would use, and then what is further inside', () => {
    const tree = saved('and-login')
    const at = elementsAt(tree, 540, 1180)
    expect(at[0].resourceId).toBe('login-button')
    expect(at.slice(1).map(({ text }) => text)).toContain('Login')
    for (const node of at.slice(1)) expect(elementAround(node)).not.toBeNull()
  })

  it('is a part of a card where the middle of that is another button', () => {
    const tree = android(
      view(
        'clickable="true" bounds="[0,0][1000,600]"',
        view('clickable="true" bounds="[400,200][600,400]"') +
          view('text="Phone" bounds="[0,0][200,100]"', '', 'android.widget.TextView')
      )
    )
    expect(elementsAt(tree, 50, 50)).toEqual([tree.nodes[2]])
  })

  it("is an app's own bar on an iPhone's keyboard, and never what holds the keys", () => {
    const own =
      '<XCUIElementTypeButton name="hide-keys" label="Hide" visible="true" accessible="true" x="300" y="490" width="100" height="39" traits="Button"/>'
    const xml = fixture('ios-login-typed').replace(
      /<XCUIElementTypeOther name="SystemInputAssistantView"/,
      `${own}$&`
    )
    const tree = readTree(xml, 'ios')
    expect(elementsAt(tree, 350, 500).map(({ accessibilityId }) => accessibilityId)).toEqual([
      'hide-keys'
    ])
    expect(isBehindKeyboard(tree, 350, 500, true)).toBe(false)
    for (let y = 2; y < 874; y += 8) {
      for (let x = 2; x < 402; x += 8) {
        for (const node of elementsAt(tree, x, y)) {
          expect([node, ...node.children].some(({ keyboard }) => keyboard)).toBe(false)
        }
      }
    }
  })

  describe("on an app's own keys, which can say that they are a keyboard's", () => {
    const element = (type: string, name: string, box: number[], traits: string): string => {
      const [x, y, width, height] = box
      return `<XCUIElementType${type} name="${name}" label="${name}" visible="true" accessible="true" x="${x}" y="${y}" width="${width}" height="${height}" traits="${traits}"/>`
    }
    const holder = (box: string, inside: string): string =>
      `<XCUIElementTypeOther visible="true" accessible="false" ${box}>${inside}</XCUIElementTypeOther>`
    const keys = [1, 2, 3]
      .map((n) => element('Button', `${n}`, [n * 100 - 50, 500, 60, 60], 'KeyboardKey, Button'))
      .join('')
    const rest =
      element('StaticText', 'Enter your PIN', [20, 100, 200, 30], 'StaticText') +
      element('Button', 'Forgot PIN', [20, 700, 200, 40], 'Button')
    const whole = 'x="0" y="0" width="400" height="800"'
    const pad = holder('x="0" y="480" width="400" height="100"', keys)
    const phone = (inside: string): ScreenTree =>
      readTree(
        `<AppiumAUT><XCUIElementTypeApplication visible="true" ${whole}>${inside}</XCUIElementTypeApplication></AppiumAUT>`,
        'ios'
      )
    const at = (tree: ScreenTree, x: number, y: number): string | undefined =>
      isBehindKeyboard(tree, x, y, true) ? 'keyboard' : elementsAt(tree, x, y)[0]?.label

    it.each([
      ['beside the rest', holder(whole, rest + keys)],
      ['in a box of their own', holder(whole, rest + pad)]
    ])('selects them and all else: %s', (_where, inside) => {
      const tree = phone(inside)
      expect([at(tree, 30, 110), at(tree, 30, 710), at(tree, 70, 520)]).toEqual([
        'Enter your PIN',
        'Forgot PIN',
        '1'
      ])
      expect(keyboardParts(tree)).toEqual([])
    })

    it.each([
      ['<XCUIElementTypeKeyboard', 'x="0" y="600" width="400" height="90"/>'],
      [
        '<XCUIElementTypeOther name="SystemInputAssistantView"',
        'x="0" y="600" width="400" height="44"/>'
      ]
    ])("keeps the rest when the phone's own is open too: %s", (type, box) => {
      const tree = phone(holder(whole, rest + keys) + `${type} visible="true" ${box}`)
      expect([at(tree, 30, 110), at(tree, 30, 710), at(tree, 70, 620)]).toEqual([
        'Enter your PIN',
        'Forgot PIN',
        'keyboard'
      ])
    })

    it("keeps the rest when something as big as the screen holds only the phone's own", () => {
      const own = '<XCUIElementTypeKeyboard visible="true" x="0" y="600" width="400" height="90"/>'
      const tree = phone(holder(whole, rest) + holder(whole, own))
      expect([at(tree, 30, 110), at(tree, 30, 710), at(tree, 70, 620)]).toEqual([
        'Enter your PIN',
        'Forgot PIN',
        'keyboard'
      ])
    })
  })

  it('goes back out over elements that only hold another of their size', () => {
    const tree = android(
      view('resource-id="card"', view('', view('text="Pay" bounds="[0,0][100,50]"')))
    )
    expect(elementAround(tree.nodes[2])).toBe(tree.nodes[0])
    expect(elementAround(tree.nodes[0])).toBeNull()
  })
})

describe('on the next screen', () => {
  const again = (
    first: ScreenTree,
    node: TreeNode,
    way: string,
    next: ScreenTree
  ): TreeNode | null =>
    findAgain(next, node, candidatesFor(first, node).find((each) => each.way === way)!)

  it.each(['ios-login', 'and-login', 'ios-detail', 'and-catalog'])(
    'finds every element of %s again when nothing changed',
    (name) => {
      const [first, next] = [saved(name), saved(name)]
      first.nodes.forEach((node, i) => {
        for (const candidate of candidatesFor(first, node)) {
          if (candidate.way !== 'place') continue
          expect(next.nodes.indexOf(findAgain(next, node, candidate)!)).toBe(i)
        }
      })
    }
  )

  it('finds a button by the words in it, and not when they are there twice', () => {
    const card = (bounds: string): string =>
      view(
        `clickable="true" bounds="${bounds}"`,
        view(`text="Pay" bounds="${bounds}"`, '', 'android.widget.TextView')
      )
    const first = android(card('[0,0][100,50]').replace('[0,0][100,50]"><', '[0,0][200,80]"><'))
    const [button] = first.nodes
    const next = android(view('bounds="[0,0][9,9]"'), card('[0,500][100,550]'))
    expect(again(first, button, 'text', next)?.tappable).toBe(true)
    const twice = android(card('[0,500][100,550]'), card('[0,700][100,750]'))
    expect(again(first, button, 'text', twice)).toBeNull()
  })

  it('finds nothing that is gone', () => {
    const [login, catalog] = [saved('ios-login'), saved('ios-catalog')]
    expect(again(login, nodeWith(login, 'login-button'), 'id', catalog)).toBeNull()
  })
})

describe('search', () => {
  const found = (tree: ScreenTree, text: string, known = new KnownSecrets()): TreeNode[] =>
    search(searchTexts(tree, secrecyOf(tree, known)), text).map((i) => tree.nodes[i])

  it('looks in names, texts, ids and types, whatever the case', () => {
    const tree = saved('and-login')
    expect(found(tree, 'LOGIN-BUTTON').map(({ resourceId }) => resourceId)).toEqual([
      'login-button'
    ])
    expect(found(tree, 'username').length).toBeGreaterThan(1)
    expect(found(tree, 'edittext').every(({ field }) => field)).toBe(true)
    expect(found(tree, 'field').some(({ field }) => field)).toBe(true)
    expect(found(tree, '  ')).toEqual([])
    expect(found(tree, 'nothing says this')).toEqual([])
  })
})

describe('a password', () => {
  const shownIos = (xml: string, held: string): string =>
    xml
      .replace('XCUIElementTypeSecureTextField', 'XCUIElementTypeTextField')
      .replace('value="Enter password"', `value="${held}"`)
  const shownAndroid = (xml: string, held: string): string =>
    xml.replace('password="true"', 'password="false"').replace(/•+/, held)
  /** What the recorder knows of a password field that it saw hidden */
  const sawIt = (tree: ScreenTree, typed?: string): KnownSecrets => {
    const known = new KnownSecrets()
    for (const node of tree.nodes) {
      if (node.secret) known.addField([fieldSigns(tree, node)], typed)
    }
    return known
  }
  const passwordIn = (tree: ScreenTree): TreeNode => nodeWith(tree, 'password-input')

  it.each(['ios-login-typed', 'and-login'])('shows no dots, but all else, of %s', (name) => {
    const tree = saved(name)
    const field = passwordIn(tree)
    const known = new KnownSecrets()
    expect(everything(tree, known)).not.toContain('•')
    const shown = describeIn(tree, field)
    expect(shown).toMatchObject({
      kind: 'field',
      name: 'Password input',
      text: null,
      visible: true
    })
    expect(shown.options[0]).toMatchObject({ way: 'id', value: 'password-input' })
    const attributes = rawAttributes(field, secrecyOf(tree, known))
    const hidden = attributes.filter(({ value }) => value === null).map((each) => each.name)
    expect(hidden).toEqual([osOf(name) === 'ios' ? 'value' : 'text'])
  })

  // Raider didn't type it, so all it knows is the field
  it.each([
    ['ios-login', 'canary-91x'],
    ['and-login', 'canary-91x'],
    ['ios-login', 'k9z'],
    ['and-login', 'k9z']
  ])('is nowhere of %s while it is shown: %s', (name, held) => {
    const known = sawIt(saved(name))
    const show = osOf(name) === 'ios' ? shownIos : shownAndroid
    // Also where an iPhone could repeat it: for its id, in the field, and in what the field is in
    const xml = show(fixture(name), held)
      .replace(
        /(<XCUIElementTypeTextField value="[^"]*" name="password-input"[^>]*)\/>/,
        (_, tag) => {
          const inner = `<XCUIElementTypeStaticText name="${held}" label="${held}" hint="${held}!" x="26" y="346" width="90" height="20" visible="true"/>`
          return `${tag}>${inner}</XCUIElementTypeTextField>`
        }
      )
      .replace('<XCUIElementTypeWindow ', `<XCUIElementTypeWindow label="Password, ${held}" `)
    const tree = readTree(xml, osOf(name))
    expect(JSON.stringify(tree.nodes.map(({ attributes }) => attributes))).toContain(held)
    expect(everything(tree, known)).not.toContain(held)
    const secrecy = secrecyOf(tree, known)
    const field = passwordIn(tree)
    expect(search(searchTexts(tree, secrecy), held)).toEqual([])
    expect(
      search(searchTexts(tree, secrecy), held.slice(0, 2)).map((i) => tree.nodes[i])
    ).not.toContain(field)
    expect(describeIn(tree, field, known).options[0]).toMatchObject({ value: 'password-input' })
  })

  it('is no way to find a field that has no id, whose content an iPhone gives as one', () => {
    const known = sawIt(saved('ios-login'))
    const xml = shownIos(fixture('ios-login'), 'canary-91x').replace(
      'name="password-input"',
      'name="canary-91x"'
    )
    const tree = readTree(xml, 'ios')
    expect(everything(tree, known)).not.toContain('canary')
  })

  it('is hidden in any other text once it was typed, by the rule for checks', () => {
    const tree = saved('ios-login')
    expect(everything(tree, new KnownSecrets())).toContain(DEMO.password)
    const known = sawIt(tree, DEMO.password)
    expect(everything(tree, known)).not.toContain(DEMO.password)
    const account = nodeWith(tree, 'test-user-1')
    expect(describeIn(tree, account, known)).toMatchObject({ name: null })
    expect(describeIn(tree, account, known).options[0]).toMatchObject({ value: 'test-user-1' })
  })

  it('is hidden in a field whose place is all it is known by', () => {
    const secret = view('password="true" text="••••"', '', 'android.widget.EditText')
    const hint = 'hint="Your code"'
    const before = android(secret.replace('text=', `${hint} text=`))
    const [field] = before.nodes
    const known = new KnownSecrets()
    known.addSteps(
      [
        {
          id: 't',
          kind: 'type',
          element: candidatesFor(before, field).at(-1)!.target,
          text: '',
          secret: true
        }
      ],
      {}
    )
    const after = android(view(`${hint} text="canary"`, '', 'android.widget.EditText'))
    expect(everything(after, known)).not.toContain('canary')
  })

  it('is hidden everywhere else on the screen that shows it, though nobody typed it here', () => {
    const known = sawIt(saved('and-login'))
    const xml = shownAndroid(fixture('and-login'), 'canary-91x')
    const tree = readTree(xml.replace('text="Username"', 'text="Use canary-91x"'), 'android')
    expect(xml).not.toContain('Use canary-91x')
    expect(everything(tree, known)).not.toContain('canary')
  })

  it.each(['typed', 'shown'])('is not the id of something that has no label: %s', (how) => {
    const cell =
      '<XCUIElementTypeCell name="canary-91x" visible="true" x="0" y="0" width="9" height="9"/>'
    const field = `<XCUIElementTypeTextField name="password-input" value="${how === 'shown' ? 'canary-91x' : ''}" visible="true" x="0" y="50" width="99" height="30"/>`
    const tree = readTree(
      `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800">${cell}${field}</XCUIElementTypeApplication></AppiumAUT>`,
      'ios'
    )
    const known = new KnownSecrets()
    known.addField(
      [{ accessibilityId: 'password-input' }],
      how === 'typed' ? 'canary-91x' : undefined
    )
    expect(everything(tree, known)).not.toContain('canary')
    expect(everything(tree, known)).toContain('password-input')
  })

  describe('that is shown already when Raider first sees its field', () => {
    const EDIT = 'android.widget.EditText'
    const network = (field: string): ScreenTree =>
      android(
        view(
          'resource-id="com.android.settings:id/ssid" hint="Network name*" text="Hello42"',
          '',
          EDIT
        ),
        field,
        view(
          'text="Joining with qzx7Wolf" bounds="[0,900][100,950]"',
          '',
          'android.widget.TextView'
        )
      )
    const ios = (attributes: string): ScreenTree =>
      readTree(
        `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><XCUIElementTypeTextField ${attributes} value="qzx7Wolf" visible="true" x="0" y="50" width="99" height="30"/></XCUIElementTypeApplication></AppiumAUT>`,
        'ios'
      )

    it.each([
      ['its id', 'resource-id="com.android.settings:id/password"', ''],
      ['its label', 'content-desc="Password*, *required"', ''],
      ['its placeholder', 'hint="Password"', ''],
      [
        'a text two levels in it',
        '',
        view('', view('text="Password"', '', 'android.widget.TextView'))
      ],
      ['a text in it', '', view('text="Password"', '', 'android.widget.TextView')]
    ])('is hidden on Android by %s', (_what, names, inside) => {
      const tree = network(view(`${names} password="false" text="qzx7Wolf"`, inside, EDIT))
      const all = everything(tree, new KnownSecrets())
      expect(all).not.toContain('qzx7')
      expect(all).toContain('Hello42')
      expect(search(searchTexts(tree, secrecyOf(tree, new KnownSecrets())), 'qzx7')).toEqual([])
    })

    it.each([
      ['its id', 'name="login-password"'],
      ['its label', 'name="qzx7Wolf" label="Password"'],
      ['its placeholder', 'name="qzx7Wolf" label="qzx7Wolf" placeholderValue="Enter password"']
    ])('is hidden on an iPhone by %s', (_what, names) => {
      expect(everything(ios(names), new KnownSecrets())).not.toContain('qzx7')
    })

    it.each([
      ['a hint for one', 'resource-id="password_hint" hint="Password hint" text="qzx7Wolf"'],
      ['an address', 'resource-id="forgot_password_email" hint="Email" text="qzx7Wolf"'],
      ['a search', 'resource-id="search" hint="Search passwords" text="qzx7Wolf"'],
      ['a field that says password only as its content', 'resource-id="note" text="password"']
    ])('does not hide %s', (_what, attributes) => {
      const tree = android(view(attributes, '', EDIT))
      expect(describeIn(tree, tree.nodes[0]).text).toBe(tree.nodes[0].text)
    })

    it('takes no caption of an empty field for a password that is hidden elsewhere', () => {
      const tree = android(
        view('resource-id="password" text="Password"', '', EDIT),
        view('text="Forgot Password?"', '', 'android.widget.Button')
      )
      expect(describeIn(tree, tree.nodes[0]).text).toBeNull()
      expect(describeIn(tree, tree.nodes[1]).text).toBe('Forgot Password?')
    })

    it('does not hide a button that says password', () => {
      const tree = android(
        view('resource-id="password" text="Forgot password?"', '', 'android.widget.Button')
      )
      expect(describeIn(tree, tree.nodes[0])).toMatchObject({ text: 'Forgot password?' })
    })

    it('does not take what is typed on an iPhone for the name of its field', () => {
      const xml =
        '<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><XCUIElementTypeTextField name="password" label="password" value="password" placeholderValue="Search" visible="true" x="0" y="50" width="99" height="30"/></XCUIElementTypeApplication></AppiumAUT>'
      const tree = readTree(xml, 'ios')
      expect(describeIn(tree, tree.nodes[1]).text).toBe('password')
    })
  })

  it('makes a field one for passwords when it holds one that was typed', () => {
    const known = new KnownSecrets()
    known.addField([], 'k9z')
    const tree = android(
      view('text="k9z" hint="New"', view('text="k9z!"'), 'android.widget.EditText')
    )
    const secrecy = secrecyOf(tree, known)
    expect(secrecy.isSecret(tree.nodes[0])).toBe(true)
    expect(everything(tree, known)).not.toContain('k9z')
  })

  it('does not show how long it is by its dots, wherever an iPhone repeats them', () => {
    const xml = fixture('ios-login-typed')
    const dots = xml.match(/•+/)![0]
    const tree = readTree(
      xml.replace('<XCUIElementTypeWindow ', `<XCUIElementTypeWindow label="Password, ${dots}" `),
      'ios'
    )
    expect(everything(tree, new KnownSecrets())).not.toContain('•')
  })

  describe('in a field that only its placeholder names', () => {
    const field = (attributes: string, place = '[0,0][100,50]'): string =>
      view(`hint="Secret word" bounds="${place}" ${attributes}`, '', 'android.widget.EditText')
    const before = android(field('password="true" text="••••"'))
    const seen = { fields: seenFields(before) }
    const textOf = (tree: ScreenTree): string | null =>
      describeElement(tree, tree.nodes[0], secrecyOf(tree, new KnownSecrets(), seen)).element.text

    it('is hidden once the field shows it', () => {
      const after = android(field('password="false" text="k9z"'))
      expect(textOf(after)).toBeNull()
      const secrecy = secrecyOf(after, new KnownSecrets(), seen)
      expect(JSON.stringify(rawAttributes(after.nodes[0], secrecy))).not.toContain('k9z')
    })

    it.each([
      ['another id', 'resource-id="password"', 'resource-id="city"'],
      ['an id that it had not', '', 'resource-id="city"'],
      ['no id where it had one', 'resource-id="password"', ''],
      ['another label', 'content-desc="Password"', 'content-desc="City"'],
      ['a label that it had not', '', 'content-desc="City"']
    ])('is no reason to hide the next field there, with %s', (_what, first, next) => {
      const was = { fields: seenFields(android(field(`password="true" text="••" ${first}`))) }
      const tree = android(field(`text="Paris" ${next}`))
      const secrecy = secrecyOf(tree, new KnownSecrets(), was)
      expect(secrecy.isSecret(tree.nodes[0])).toBe(false)
      expect(describeElement(tree, tree.nodes[0], secrecy).element.text).toBe('Paris')
    })

    it.each(['ios', 'android'] as const)(
      'is hidden when only the label changes along with that: %s',
      (os) => {
        const at = (secret: boolean): ScreenTree => {
          const label = secret ? 'Password hidden' : 'Password shown'
          if (os === 'android') {
            const text = secret ? '••••' : 'k9z'
            return android(
              field(`resource-id="pw" content-desc="${label}" password="${secret}" text="${text}"`)
            )
          }
          const tag = `XCUIElementType${secret ? 'SecureTextField' : 'TextField'}`
          return readTree(
            `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><${tag} placeholderValue="Secret word" name="pw" label="${label}" value="${secret ? '•••' : 'k9z'}" visible="true" x="0" y="0" width="99" height="30"/></XCUIElementTypeApplication></AppiumAUT>`,
            'ios'
          )
        }
        const was = { fields: seenFields(at(true)) }
        expect(everything(at(false), new KnownSecrets(), was)).not.toContain('k9z')
      }
    )

    it('is hidden on an iPhone too, which can give the placeholder or the content as an id', () => {
      const at = (tag: string, attributes: string): ScreenTree =>
        readTree(
          `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><XCUIElementType${tag} placeholderValue="Secret word" ${attributes} visible="true" x="0" y="0" width="99" height="30"/></XCUIElementTypeApplication></AppiumAUT>`,
          'ios'
        )
      const was = { fields: seenFields(at('SecureTextField', 'name="Secret word" value="•••"')) }
      const tree = at('TextField', 'name="k9z" value="k9z"')
      expect(everything(tree, new KnownSecrets(), was)).not.toContain('k9z')
    })

    it('is no reason to hide another field: one somewhere else, or called otherwise', () => {
      expect(textOf(android(field('text="Berlin"', '[0,300][100,350]')))).toBe('Berlin')
      const city = field('text="Berlin"').replace('Secret word', 'City')
      expect(textOf(android(city))).toBe('Berlin')
    })
  })

  describe("in the suggestions above an iPhone's keyboard", () => {
    const withBar = (name: string): ScreenTree =>
      readTree(
        fixture(name).replace(
          'name="Typing Predictions" label="Typing Predictions"',
          'name="&quot;k9z&quot;" label="&quot;k9z&quot;"'
        ),
        'ios'
      )
    it('is hidden while a password field is on the screen', () => {
      const tree = withBar('ios-login-typed')
      expect(tree.nodes.some(({ label }) => label === '"k9z"')).toBe(true)
      expect(everything(tree, new KnownSecrets())).not.toContain('k9z')
      expect(search(searchTexts(tree, secrecyOf(tree, new KnownSecrets())), 'k9')).toEqual([])
    })

    it('is hidden after one was used, and shown when there is none', () => {
      const tree = readTree(
        `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800"><XCUIElementTypeOther name="SystemInputAssistantView" x="0" y="500" width="400" height="44"><XCUIElementTypeOther name="k9z" x="0" y="500" width="100" height="44"/></XCUIElementTypeOther></XCUIElementTypeApplication></AppiumAUT>`,
        'ios'
      )
      const shownWith = (typesSecret: boolean): string =>
        JSON.stringify(treeRows(tree, secrecyOf(tree, new KnownSecrets(), { typesSecret })))
      expect(shownWith(true)).not.toContain('k9z')
      expect(shownWith(false)).toContain('k9z')
    })
  })

  describe('does not hide more than it has to', () => {
    it.each(['ios-login', 'and-login'])('an id that has the password in it: %s', (name) => {
      const tree = saved(name)
      const known = sawIt(tree, 'password')
      const { options, chosen } = describeIn(tree, passwordIn(tree), known)
      expect(options[chosen]).toMatchObject({ way: 'id', value: 'password-input' })
      expect(search(searchTexts(tree, secrecyOf(tree, known)), 'password-input')).toEqual([
        tree.nodes.indexOf(passwordIn(tree))
      ])
      const row = treeRows(tree, secrecyOf(tree, known))[tree.nodes.indexOf(passwordIn(tree))]
      expect(row.id).toBe('password-input')
    })

    it("an app's id, for a short password that the field shows", () => {
      const secret = 'resource-id="com.demo:id/pw" text="demo"'
      const tree = android(
        view(
          'resource-id="com.demo:id/form" bounds="[0,0][200,90]"',
          view(secret, '', 'android.widget.EditText')
        )
      )
      const known = new KnownSecrets()
      known.addField([{ resourceId: 'com.demo:id/pw' }])
      const [form, field] = tree.nodes
      expect(describeIn(tree, form, known).options[0].value).toBe('com.demo:id/form')
      expect(describeIn(tree, field, known)).toMatchObject({ text: null })
      expect(describeIn(tree, field, known).options[0].value).toBe('com.demo:id/pw')
    })

    it('a number that is where something is, which would tell a PIN', () => {
      const pin = view(
        'text="1234" resource-id="pin" index="1234" bounds="[0,0][100,1234]"',
        '',
        'android.widget.EditText'
      )
      const tree = android(pin, view('index="1234" text="1234" bounds="[1234,0][1300,9]"'))
      const known = new KnownSecrets()
      known.addField([{ resourceId: 'pin' }], '1234')
      for (const node of tree.nodes) {
        const hidden = rawAttributes(node, secrecyOf(tree, known)).filter((a) => a.value === null)
        expect(hidden.map(({ name }) => name)).toEqual(['text'])
      }
    })

    it("an iPhone's id, unless that is what the element says or holds", () => {
      const item = (attributes: string, y: number): string =>
        `<XCUIElementTypeOther ${attributes} visible="true" x="0" y="${y}" width="9" height="9"/>`
      const tree = readTree(
        `<AppiumAUT><XCUIElementTypeApplication x="0" y="0" width="400" height="800">${[
          item('name="hunter22-row" label="Row"', 0),
          item('name="hunter22" label="hunter22"', 20),
          item('name="hunter22" value="hunter22"', 40)
        ].join('')}</XCUIElementTypeApplication></AppiumAUT>`,
        'ios'
      )
      const known = new KnownSecrets()
      known.addField([], 'hunter22')
      const secrecy = secrecyOf(tree, known)
      const names = tree.nodes.slice(1).map((node) => {
        return rawAttributes(node, secrecy).find(({ name }) => name === 'name')?.value
      })
      expect(names).toEqual(['hunter22-row', null, null])
    })

    it.each(['ios-login', 'and-login'])('the other fields and texts of %s', (name) => {
      const tree = saved(name)
      const user = nodeWith(tree, 'username-input')
      for (const known of [new KnownSecrets(), sawIt(tree), sawIt(tree, 'hunter2')]) {
        const { text, name: called, options } = describeIn(tree, user, known)
        expect(text).toBe(user.text)
        expect(called).toBe('Username input')
        expect(options.length).toBeGreaterThan(1)
        const secrecy = secrecyOf(tree, known)
        expect(rawAttributes(user, secrecy).every(({ value }) => value !== null)).toBe(true)
        // Its own content is all that is hidden
        const hidden = tree.nodes.filter((node) =>
          rawAttributes(node, secrecy).some(({ value }) => value === null)
        )
        expect(hidden).toEqual([passwordIn(tree)])
      }
    })

    it('a word that a short password is only a part of', () => {
      const tree = android(view('text="Testing"'), view('text="test" bounds="[0,60][9,90]"'))
      const known = new KnownSecrets()
      known.addField([], 'test')
      expect(describeIn(tree, tree.nodes[0], known).text).toBe('Testing')
      expect(describeIn(tree, tree.nodes[1], known).text).toBeNull()
    })

    it('another field in the same place, or the next one of a form that uses one for all', () => {
      const login = fixture('ios-login').replace(/password-input|Password input/g, 'answer')
      const known = sawIt(readTree(login, 'ios'))
      const other = shownIos(login, 'Berlin')
      for (const change of [/"answer"|"Enter password"/g, /"Enter password"/g]) {
        const tree = readTree(other.replace(change, '"City"'), 'ios')
        const field = tree.nodes.find(({ text }) => text === 'Berlin')!
        expect(describeIn(tree, field, known).text).toBe('Berlin')
      }
    })

    it('what was typed for all to see, though a password is the same word', () => {
      const tree = android(view('text="demo"'))
      const known = new KnownSecrets()
      known.addField([], 'demo')
      known.addPlain('demo')
      expect(describeIn(tree, tree.nodes[0], known).text).toBe('demo')
    })

    it('the placeholder of an empty field, which other texts say too', () => {
      const known = sawIt(saved('ios-login'))
      const tree = readTree(shownIos(fixture('ios-login'), 'Enter password'), 'ios')
      const label = tree.nodes.find(({ text }) => text === 'Password')!
      expect(describeIn(tree, label, known).text).toBe('Password')
    })
  })
})

describe('the signs of all fields at once', () => {
  it.each(['ios-login', 'ios-login-typed', 'and-login', 'and-web', 'ios-catalog'])(
    'are those of each one: %s',
    (name) => {
      const tree = saved(name)
      const all = allFieldSigns(tree)
      const fields = tree.nodes.filter(({ field }) => field)
      expect([...all.keys()]).toEqual(fields)
      for (const node of fields) expect(all.get(node)).toEqual(fieldSigns(tree, node))
    }
  )
})

describe('a very large screen', () => {
  const rows = (count: number): ScreenTree =>
    android(
      view(
        'scrollable="true" bounds="[0,0][1000,2000]"',
        Array.from({ length: count / 4 }, (_, i) =>
          view(
            `clickable="true" resource-id="row-${i}" bounds="[0,${i * 9}][1000,${i * 9 + 9}]"`,
            view(
              `text="Row ${i}" bounds="[0,${i * 9}][500,${i * 9 + 9}]"`,
              '',
              'android.widget.TextView'
            ) +
              view(
                `text="Note ${i}" bounds="[500,${i * 9}][900,${i * 9 + 9}]"`,
                '',
                'android.widget.EditText'
              ) +
              view(`content-desc="Pic ${i}" bounds="[900,${i * 9}][1000,${i * 9 + 9}]"`)
          )
        ).join('')
      ) +
        view(
          'password="true" hint="Code" text="••" bounds="[0,1900][99,1950]"',
          '',
          'android.widget.EditText'
        )
    )

  // The goal is 100 ms for the panel and 500 ms for the tree; a busy computer gets more
  it.each([5000, 19_990])('is shown quickly: %d elements', (count) => {
    const tree = rows(count)
    const known = new KnownSecrets()
    known.addField([fieldSigns(tree, tree.nodes.at(-1)!)], 'hunter22')
    const time = (work: () => unknown): number => {
      const start = performance.now()
      work()
      return Math.round(performance.now() - start)
    }
    let secrecy = secrecyOf(tree, known)
    const took = {
      secrecy: time(() => (secrecy = secrecyOf(tree, known))),
      select: time(() => describeElement(tree, tree.nodes[count - 5], secrecy)),
      tree: time(() => treeRows(tree, secrecy)),
      search: time(() => search(searchTexts(tree, secrecy), 'row 12')),
      point: time(() => elementsAt(tree, 300, 1000))
    }
    expect(took.select + took.secrecy + took.point).toBeLessThan(1500)
    expect(took.tree).toBeLessThan(2000)
    expect(took.search).toBeLessThan(2000)
  })
})
