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
import { secrecyOf } from '../../../../src/main/handlers/mobile/recorder/secrecy'
import {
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
function everything(tree: ScreenTree, known: KnownSecrets): string {
  const secrecy = secrecyOf(tree, known)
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

  describe('does not hide more than it has to', () => {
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
      const known = sawIt(saved('ios-login'))
      const other = shownIos(fixture('ios-login'), 'Berlin')
      for (const change of [/password-input|Password input|Enter password/g, /Enter password/g]) {
        const tree = readTree(other.replace(change, 'City'), 'ios')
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
