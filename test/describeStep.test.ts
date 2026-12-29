import { describeStep, foundBy } from '@shared/describeStep'
import { englishText } from '@shared/describeStepEnglish'
import type { ElementTarget } from '@shared/types/step'

const labelled: ElementTarget = { strategy: 'id', value: 'login', label: 'Log in' }
const bare: ElementTarget = { strategy: 'css', value: '.btn' }
const id = 's1'

describe('describeStep', () => {
  it('describes navigate', () => {
    expect(describeStep({ id, kind: 'navigate', url: 'https://x.test' })).toEqual({
      key: 'recorder.commandParser.visit',
      values: { url: 'https://x.test' }
    })
  })

  it('shows the label for a labelled element', () => {
    expect(describeStep({ id, kind: 'click', element: labelled })).toEqual({
      key: 'recorder.commandParser.clickElement',
      values: { element: 'Log in' }
    })
  })

  it('says "this element" when there is no label and no locator, never a raw selector', () => {
    expect(describeStep({ id, kind: 'click', element: bare })).toEqual({
      key: 'recorder.commandParser.clickElement',
      values: { element: 'this element' }
    })
    const xp: ElementTarget = { strategy: 'xpath', value: '//div[2]/a' }
    const { values } = describeStep({ id, kind: 'click', element: xp })
    expect(JSON.stringify(values)).not.toMatch(/css=|xpath=|id=/)
  })

  it('calls a click on a bare page region "an empty area", never "this element" (R4)', () => {
    const region: ElementTarget = { strategy: 'css', value: 'main > div', region: true }
    expect(describeStep({ id, kind: 'click', element: region })).toEqual({
      key: 'recorder.commandParser.clickRegion',
      values: {}
    })
    expect(englishText('recorder.commandParser.clickRegion')).toBe(
      'Click an empty area of the page'
    )
  })

  it('keeps the name of a region that has one, such as a labelled nav', () => {
    const named: ElementTarget = { strategy: 'css', value: 'nav', label: 'Main', region: true }
    expect(describeStep({ id, kind: 'click', element: named })).toEqual({
      key: 'recorder.commandParser.clickElement',
      values: { element: 'Main' }
    })
    const byRole: ElementTarget = {
      strategy: 'css',
      value: 'aside',
      region: true,
      locator: { by: 'role', role: 'complementary', name: 'Sidebar' }
    }
    expect(describeStep({ id, kind: 'click', element: byRole }).values.element).toBe('Sidebar')
  })

  it('falls back to the locator name when there is no label', () => {
    const el = (locator: ElementTarget['locator']): ElementTarget => ({ ...bare, locator })
    const name = (l: ElementTarget['locator']): string =>
      describeStep({ id, kind: 'click', element: el(l) }).values.element
    expect(name({ by: 'role', role: 'button', name: 'Save' })).toBe('Save')
    expect(name({ by: 'label', text: 'Email' })).toBe('Email')
    expect(name({ by: 'text', text: 'Welcome' })).toBe('Welcome')
    expect(name({ by: 'testId', attribute: 'data-testid', value: 'save-btn' })).toBe('save-btn')
    expect(name({ by: 'css', value: '.a', positional: true })).toBe('this element')
  })

  it('describes type', () => {
    expect(describeStep({ id, kind: 'type', element: labelled, text: 'bob' })).toEqual({
      key: 'recorder.commandParser.typeText',
      values: { element: 'Log in', text: 'bob' }
    })
  })

  it('describes a secret type step by where its value comes from, never by a value', () => {
    expect(
      describeStep({
        id,
        kind: 'type',
        element: labelled,
        text: '',
        secret: true,
        secretName: 'RAIDER_SECRET_2'
      })
    ).toEqual({
      key: 'recorder.commandParser.typeSecret',
      values: { element: 'Log in', name: 'RAIDER_SECRET_2' }
    })
  })

  it('describes pressKey, naming the space bar', () => {
    expect(describeStep({ id, kind: 'pressKey', element: bare, key: 'Enter' })).toEqual({
      key: 'recorder.commandParser.pressKey',
      values: { element: 'this element', key: 'Enter' }
    })
    expect(describeStep({ id, kind: 'pressKey', element: bare, key: ' ' }).values.key).toBe('Space')
  })

  it.each([
    ['visible', 'recorder.commandParser.waitForElementDisplayed'],
    ['hidden', 'recorder.commandParser.waitForElementDisappear'],
    ['enabled', 'recorder.commandParser.waitForElementEnabled']
  ] as const)('describes wait until %s', (until, key) => {
    expect(describeStep({ id, kind: 'wait', element: labelled, until })).toEqual({
      key,
      values: { element: 'Log in' }
    })
  })

  it.each([
    ['displayed', 'assertElementDisplayed'],
    ['notDisplayed', 'assertElementNotDisplayed'],
    ['enabled', 'assertElementEnabled'],
    ['checked', 'assertElementChecked']
  ] as const)('describes the %s assertion', (check, key) => {
    expect(describeStep({ id, kind: 'assert', check, element: labelled })).toEqual({
      key: `recorder.commandParser.${key}`,
      values: { element: 'Log in' }
    })
  })

  it.each([
    ['textEquals', 'assertElementTextEquals'],
    ['textIncludes', 'assertElementTextIncludes'],
    ['valueEquals', 'assertElementValue']
  ] as const)('describes the %s assertion with its expected text', (check, key) => {
    expect(describeStep({ id, kind: 'assert', check, element: bare, expected: 'Hi' })).toEqual({
      key: `recorder.commandParser.${key}`,
      values: { element: 'this element', text: 'Hi' }
    })
  })

  it('describes page title and url assertions', () => {
    expect(describeStep({ id, kind: 'assert', check: 'titleEquals', expected: 'Home' })).toEqual({
      key: 'recorder.commandParser.assertPageTitle',
      values: { title: 'Home' }
    })
    expect(describeStep({ id, kind: 'assert', check: 'urlIncludes', expected: '/a' })).toEqual({
      key: 'recorder.commandParser.assertUrlContains',
      values: { url: '/a' }
    })
  })

  it('describes switching into and out of a frame', () => {
    expect(describeStep({ id, kind: 'switchFrame', element: bare })).toEqual({
      key: 'recorder.commandParser.switchToFrame',
      values: { element: 'this element' }
    })
    expect(describeStep({ id, kind: 'switchFrame' })).toEqual({
      key: 'recorder.commandParser.switchToDefaultContent',
      values: {}
    })
  })

  it('never exposes Ruby for custom steps', () => {
    expect(describeStep({ id, kind: 'custom', code: '@driver.quit' })).toEqual({
      key: 'recorder.step.custom',
      values: {}
    })
  })

  it('describes an unknown kind as a custom step instead of crashing', () => {
    const future = { id, kind: 'hover', element: bare } as unknown as Parameters<
      typeof describeStep
    >[0]
    expect(describeStep(future)).toEqual({ key: 'recorder.step.custom', values: {} })
  })

  it('has an English string for every key it can produce', async () => {
    const en = (await import('@assets/translations/en.json')).default as Record<string, unknown>
    const lookup = (key: string): unknown =>
      key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], en)
    const steps = [
      { id, kind: 'navigate', url: 'u' },
      { id, kind: 'click', element: bare },
      { id, kind: 'type', element: bare, text: 't' },
      { id, kind: 'pressKey', element: bare, key: 'Tab' },
      { id, kind: 'wait', element: bare, until: 'visible' },
      { id, kind: 'wait', element: bare, until: 'hidden' },
      { id, kind: 'wait', element: bare, until: 'enabled' },
      ...(
        [
          'displayed',
          'notDisplayed',
          'enabled',
          'checked',
          'textEquals',
          'textIncludes',
          'valueEquals'
        ] as const
      ).map((check) => ({ id, kind: 'assert', check, element: bare, expected: 'x' })),
      { id, kind: 'assert', check: 'titleEquals', expected: 'x' },
      { id, kind: 'assert', check: 'urlIncludes', expected: 'x' },
      { id, kind: 'switchFrame', element: bare },
      { id, kind: 'switchFrame' },
      { id, kind: 'custom', code: 'x' }
    ] as Parameters<typeof describeStep>[0][]
    for (const step of steps) {
      expect(typeof lookup(describeStep(step).key), describeStep(step).key).toBe('string')
    }
    expect(lookup('recorder.step.custom')).toBe('Custom code step')
  })
})

describe('foundBy', () => {
  it('shows only the start of long words', () => {
    const text = 'word '.repeat(30).trim()
    const found = foundBy({ strategy: 'xpath', value: '//x', locator: { by: 'mobileText', text } })
    expect(found?.values.text).toMatch(/^word .*word…$/)
    expect(found?.values.text.length).toBeLessThanOrEqual(60)
  })

  const el = (locator: ElementTarget['locator'], strategy: ElementTarget['strategy'] = 'css') =>
    ({ strategy, value: 'x', locator }) as ElementTarget
  const text = (e: ElementTarget): string | null => {
    const f = foundBy(e)
    return f && englishText(f.key, f.values)
  }

  it('returns null without an element', () => {
    expect(foundBy(undefined)).toBeNull()
  })

  it.each([
    [{ by: 'role', role: 'button', name: 'Save' }, 'Found by role · button "Save"', false],
    [{ by: 'role', role: 'textbox', name: 'Email' }, 'Found by role · text box "Email"', false],
    [{ by: 'role', role: 'radio', name: 'Red' }, 'Found by role · radio button "Red"', false],
    [{ by: 'role', role: 'combobox', name: 'Country' }, 'Found by role · dropdown "Country"', false],
    [{ by: 'role', role: 'tab', name: 'Home' }, 'Found by role · tab "Home"', false],
    [{ by: 'label', text: 'Email' }, 'Found by label · "Email"', false],
    [{ by: 'testId', attribute: 'data-qa', value: 'save' }, 'Found by test id · save', false],
    [{ by: 'text', text: 'Hello' }, 'Found by text · "Hello"', false],
    [{ by: 'id', value: 'login' }, 'Found by id', false],
    [{ by: 'css', value: '.a', positional: false }, 'Found by CSS', false],
    [{ by: 'css', value: '.a > b:nth-child(2)', positional: true }, 'Found by CSS', true],
    [{ by: 'xpath', value: '//a' }, 'Found by XPath', true]
  ] as const)('describes %j', (locator, expected, weak) => {
    expect(text(el(locator))).toBe(expected)
    expect(foundBy(el(locator))?.weak).toBe(weak)
  })

  it('describes older steps that have no locator', () => {
    expect(text(el(undefined, 'css'))).toBe('Found by CSS (older recording)')
    expect(foundBy(el(undefined, 'css'))?.weak).toBe(true)
    expect(text(el(undefined, 'xpath'))).toBe('Found by XPath (older recording)')
    expect(foundBy(el(undefined, 'xpath'))?.weak).toBe(true)
    expect(text(el(undefined, 'id'))).toBe('Found by id')
    expect(foundBy(el(undefined, 'id'))?.weak).toBe(false)
  })

  it.each([
    ['[data-testid="save"]', false],
    ['[name="email"]', false],
    ['#login', false],
    ['#ember1234', true],
    ['#a1b2c3d4e5', true],
    ['form > button:nth-of-type(2)', true],
    ['.btn', true],
    ['[data-testid="a"] button', true]
  ])('flags the older css %s as weak only when it is fragile', (value, weak) => {
    const older = { strategy: 'css', value } as ElementTarget
    expect(text(older)).toBe('Found by CSS (older recording)')
    expect(foundBy(older)?.weak).toBe(weak)
  })
})

describe('a step in a row', () => {
  type Within = Extract<ElementTarget['locator'], { by: 'within' }>
  const target = (
    inner: Within['inner'],
    role: 'row' | 'listitem' = 'row',
    label?: string
  ): ElementTarget =>
    ({
      strategy: 'xpath',
      value: '//x',
      label,
      locator: { by: 'within', container: { role, text: 'Ada' }, inner }
    }) as ElementTarget
  const say = (step: object): string => {
    const { key, values } = describeStep({ id: 'x', ...step } as Parameters<typeof describeStep>[0])
    return englishText(key, values)
  }
  const remove = { by: 'role', role: 'button', name: 'Remove' } as const

  it.each([
    [target(remove), 'Click "Remove" in the row with "Ada"'],
    [target(remove, 'listitem'), 'Click "Remove" in the list item with "Ada"'],
    [target(remove, 'row', 'Remove…'), 'Click "Remove…" in the row with "Ada"'],
    [target({ by: 'role', role: 'checkbox' }), 'Click the checkbox in the row with "Ada"'],
    [target({ by: 'role', role: 'spinbutton' }), 'Click the number box in the row with "Ada"'],
    [target({ by: 'text', text: 'Active' }), 'Click "Active" in the row with "Ada"'],
    [target(null), 'Click the row with "Ada"'],
    [target(null, 'listitem', 'Ada'), 'Click the list item with "Ada"'],
    [{ ...target(null), region: true }, 'Click the row with "Ada"']
  ])('%j reads %s', (element, expected) => {
    expect(say({ kind: 'click', element })).toBe(expected)
  })

  it('has a sentence for every kind of step', () => {
    const element = target(remove)
    const where = '"Remove" in the row with "Ada"'
    expect(say({ kind: 'type', element, text: 'hi' })).toBe(`Type "hi" into ${where}`)
    expect(say({ kind: 'assert', check: 'textEquals', element, expected: 'x' })).toBe(
      `Assert that ${where} has text equal to "x"`
    )
    // The page's title has no element, whatever the step carries
    expect(say({ kind: 'assert', check: 'titleEquals', element, expected: 'x' })).toBe(
      'Assert that page title equals "x"'
    )
    const steps = [
      { kind: 'type', element, text: '', secret: true, secretName: 'RAIDER_SECRET_1' },
      { kind: 'pressKey', element, key: 'Enter' },
      ...['visible', 'hidden', 'enabled'].map((until) => ({ kind: 'wait', element, until })),
      ...['displayed', 'notDisplayed', 'enabled', 'checked', 'textIncludes', 'valueEquals'].map(
        (check) => ({ kind: 'assert', check, element, expected: 'x' })
      ),
      { kind: 'switchFrame', element }
    ]
    for (const step of steps) {
      expect(say(step)).toContain(where)
      expect(say(step)).not.toContain('recorder.')
    }
  })

  it('says it was found by the row text, and does not warn', () => {
    const f = foundBy(target(remove))!
    expect(englishText(f.key, f.values)).toBe('Found by row text · "Ada"')
    expect(f.weak).toBe(false)
    const l = foundBy(target(null, 'listitem'))!
    expect(englishText(l.key, l.values)).toBe('Found by list item text · "Ada"')
  })
})
