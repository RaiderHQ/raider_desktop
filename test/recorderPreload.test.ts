import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { recorderEventToStep } from '../src/main/handlers/recording/recorderEvent'
import { assertionRequestFrom } from '../src/main/handlers/recording/pickMode'
import type { RecorderEventData } from '../src/main/handlers/recording/recorderEvent'
import { describeStep } from '../src/shared/describeStep'
import { englishText } from '../src/shared/describeStepEnglish'
import type { PickCandidate } from '../src/shared/types/pick'
import type { ElementTarget } from '../src/shared/types/step'

vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() },
  Menu: { buildFromTemplate: vi.fn() },
  ipcRenderer: {
    invoke: async (): Promise<unknown> => (await waitForProject, { rowLocators: true }),
    send: (channel: string, data: unknown): unknown => sent.push([channel, data]),
    on: (channel: string, handler: (...args: unknown[]) => void): unknown =>
      handlers.set(channel, handler)
  }
}))
// The recorder picks with the user's own clicks only, and jsdom's are not
vi.mock('../src/preload/pickMode', async (original) => {
  const { installPickMode } = await original<typeof import('../src/preload/pickMode')>()
  return {
    installPickMode: (
      ...[win, send, candidate]: Parameters<typeof installPickMode>
    ): ReturnType<typeof installPickMode> =>
      installPickMode(
        win,
        (channel, data) => send(channel, data),
        candidate,
        () => true
      )
  }
})
vi.mock('../src/main/handlers/appState', () => ({ appState: {} }))
// Pages only here: the phone's recorder needs the whole app
vi.mock('../src/main/handlers/mobile/recorder/recorder', () => ({
  setPhonePick: vi.fn(),
  stopPhoneRecording: vi.fn()
}))

interface Hoisted {
  sent: [string, unknown][]
  handlers: Map<string, (...args: unknown[]) => void>
  waitForProject: Promise<void>
  projectKnown: () => void
}
const { sent, handlers, waitForProject, projectKnown } = vi.hoisted((): Hoisted => {
  let projectKnown = (): void => {}
  const waitForProject = new Promise<void>((resolve) => (projectKnown = resolve))
  return { sent: [], handlers: new Map(), waitForProject, projectKnown: (): void => projectKnown() }
})

const q = <T extends Element = HTMLInputElement>(selector: string): T =>
  document.querySelector<T>(selector)!
const fire = (el: Element, type: string, init: EventInit = {}): boolean =>
  el.dispatchEvent(new Event(type, { bubbles: true, ...init }))
const press = (el: Element, key: string): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
/** The step a click on the element would add, as the user reads it. */
const click = (selector: string): string => {
  fire(q(selector), 'click', { cancelable: true })
  const event = sent.filter(([channel]) => channel === 'recorder-event').pop()![1]
  const { key, values } = describeStep(recorderEventToStep(event as RecorderEventData)!)
  return englishText(key, values)
}
/** The candidate sent for a click on the element in pick mode. */
const pickFor = (selector: string, purpose?: string): PickCandidate => {
  handlers.get('recorder-pick-mode')!({}, true, purpose)
  fire(q(selector), 'click', { cancelable: true })
  return sent.filter(([channel]) => channel === 'recorder-picked').pop()![1] as PickCandidate
}
/** Types into the field, which then reacts through the page's input listener. */
const edit = (field: HTMLInputElement, value: string): void => {
  field.value = value
  fire(field, 'input')
}
/** The element of the last step the recorder would add. */
const lastElement = (): ElementTarget | undefined => {
  const event = sent.filter(([channel]) => channel === 'recorder-event').pop()![1]
  const step = recorderEventToStep(event as RecorderEventData)
  return step && 'element' in step ? step.element : undefined
}
const rowText = (): string | undefined => {
  const l = lastElement()?.locator
  return l?.by === 'within' ? l.container.text : undefined
}

const cart = (total1 = '$5.00', name1 = ''): void => {
  document.body.innerHTML = `<table><tbody>
    <tr><td>${name1}</td><td><input value="1"></td><td id="total">${total1}</td></tr>
    <tr><td>Pears</td><td><input value="1"></td><td>$7.00</td></tr></tbody></table>`
}
const list = (): void => {
  document.body.innerHTML =
    '<ul><li><input><span id="hello">Hello you</span></li><li><input><span>Other</span></li></ul>'
}
/** The page shows the typed value in `selector`. */
const reacts = (selector: string, text: (value: string) => string): void => {
  const field = q('input')
  field.addEventListener('input', () => (q(selector).textContent = text(field.value)))
}

await import('../src/preload/recorderPreload')

beforeEach(() => {
  sent.length = 0
  document.body.innerHTML = ''
})

const svg = '<svg><g><path d="M0 0"></path><path d="M1 1"></path></g></svg>'
const rows = (cell: string): void => {
  document.body.innerHTML = `<table><tbody>${['Ada', 'Grace']
    .map((name) => `<tr><td>${name}</td><td>${cell}</td></tr>`)
    .join('')}</tbody></table>`
}
const positional = { by: 'css', positional: true }

// First, while the project's settings are still on their way: as with an older ruby_raider
describe('an icon in a button, in a project without rows', () => {
  it('records the button when that is found by its name', () => {
    document.body.innerHTML = `<button aria-label="Remove">${svg}</button><button>${svg}</button>`
    expect(click('path')).toBe('Click "Remove"')
    expect(lastElement()?.locator).toMatchObject({ by: 'role', role: 'button', name: 'Remove' })
  })

  it('stays the icon when the button is found by its position', () => {
    rows(`<button aria-label="Remove">${svg}</button>`)
    click('path')
    expect(lastElement()).toMatchObject({ value: expect.stringMatching(/path/) })
    expect(lastElement()?.locator).toMatchObject(positional)
  })
})

describe('a field the user is in when the recorder starts', () => {
  it('uses no text that may come from what was typed', async () => {
    list()
    reacts('#hello', (value) => `Hello ${value}`)
    const field = q('input')
    field.focus()
    edit(field, 'Grace')
    projectKnown()
    await new Promise((resolve) => setTimeout(resolve))
    fire(field, 'change')
    expect(lastElement()?.locator).toMatchObject({ by: 'css', positional: true })
  })

  it('still uses another text of the row', () => {
    cart('$5.00', 'Apples')
    const field = q('input')
    edit(field, '3')
    fire(field, 'change')
    expect(rowText()).toBe('Apples')
  })
})

describe('the row of a typed-in field', () => {
  it('is known by a text it had before the edit', () => {
    list()
    reacts('#hello', (value) => `Hello ${value}`)
    const field = q('input')
    field.focus()
    edit(field, 'Grace')
    fire(field, 'change')
    expect(rowText()).toBe('Hello you')
  })

  it('is not known by an amount that follows the field', () => {
    cart()
    reacts('#total', (value) => `$${Number(value) * 5}.00`)
    const field = q('input')
    field.focus()
    edit(field, '3')
    fire(field, 'change')
    expect(lastElement()?.locator).toMatchObject({ by: 'css', positional: true })
  })

  // The test clears the field before it types, and the page may work the number out again then
  it('is not known by a text with a number in it', () => {
    cart('4.00 EUR', 'Rose tea for 4.00')
    const field = q('input')
    field.focus()
    edit(field, '3')
    fire(field, 'change')
    expect(lastElement()?.locator).toMatchObject({ by: 'css', positional: true })
  })

  it('may have a number in it for a click or a check', () => {
    cart('4.00 EUR', 'Rose tea for 4.00')
    const field = q('input')
    field.focus()
    fire(field, 'click', { cancelable: true })
    expect(rowText()).toBe('Rose tea for 4.00')
    fire(field, 'contextmenu', { cancelable: true })
    const container = { role: 'row', text: 'Rose tea for 4.00' }
    expect(sent.pop()![1]).toMatchObject({ locator: { by: 'within', container } })
  })

  it('is read before the page reacts to the focus, for the click that gave it', () => {
    list()
    const field = q('input')
    q('#hello').textContent = 'Ada'
    field.addEventListener('focus', () => (q('#hello').textContent = 'Editing'))
    fire(field, 'pointerdown')
    field.focus()
    fire(field, 'click', { cancelable: true })
    expect(rowText()).toBe('Ada')
    fire(field, 'pointerdown')
    fire(field, 'click', { cancelable: true })
    expect(rowText()).toBe('Editing')
  })

  it('is read again for a click long after the focus', () => {
    list()
    const field = q('input')
    q('#hello').textContent = 'Loading'
    field.focus()
    q('#hello').textContent = 'Ada'
    fire(field, 'pointerdown')
    fire(field, 'click', { cancelable: true })
    expect(rowText()).toBe('Ada')
  })

  it('is the same for the keys pressed in it', () => {
    list()
    reacts('#hello', (value) => `Hello ${value}`)
    const field = q('input')
    field.focus()
    edit(field, 'Grace')
    press(field, 'Enter')
    expect(rowText()).toBe('Hello you')
  })

  it('is looked for again once the field was left', () => {
    list()
    const field = q('input')
    field.focus()
    field.blur()
    q('#hello').textContent = 'Milk'
    field.focus()
    edit(field, 'x')
    fire(field, 'change')
    expect(rowText()).toBe('Milk')
  })

  it('is looked for again before the edit that follows a recorded one', () => {
    list()
    const field = q('input')
    field.focus()
    edit(field, 'x')
    fire(field, 'change')
    q('#hello').textContent = 'Milk'
    press(field, 'a')
    q('#hello').textContent = 'Bread'
    edit(field, 'xa')
    fire(field, 'change')
    expect(rowText()).toBe('Milk')
  })

  it('stays when only the window loses the focus', () => {
    list()
    reacts('#hello', (value) => `Hi ${value}`)
    const field = q('input')
    field.focus()
    edit(field, 'Grace')
    q('#hello').textContent = 'Bread'
    field.dispatchEvent(new FocusEvent('blur'))
    field.dispatchEvent(new FocusEvent('focus'))
    fire(field, 'change')
    expect(rowText()).toBe('Hello you')
  })

  it('is read again before the first edit, however long the field had the focus', () => {
    list()
    const field = q('input')
    q('#hello').textContent = 'Loading'
    field.focus()
    q('#hello').textContent = 'Ada'
    press(field, 'a')
    q('#hello').textContent = 'Hello a'
    edit(field, 'a')
    fire(field, 'change')
    expect(rowText()).toBe('Ada')
  })

  it.each(['beforeinput', 'pointerdown'])('is read again on %s', (type) => {
    list()
    const field = q('input')
    field.focus()
    q('#hello').textContent = 'Ada'
    fire(field, type)
    edit(field, 'x')
    fire(field, 'change')
    expect(rowText()).toBe('Ada')
  })

  it('is read again when the page has cleared the field', () => {
    list()
    const field = q('input')
    field.focus()
    edit(field, 'yes')
    press(field, 'Enter')
    field.value = ''
    q('#hello').textContent = 'Next question'
    press(field, 'n')
    edit(field, 'no')
    press(field, 'Enter')
    expect(rowText()).toBe('Next question')
  })

  it('is not read again when the page only formats what was typed', async () => {
    list()
    const field = q('input')
    field.addEventListener('input', () => (field.value = `${field.value}.00`))
    field.focus()
    edit(field, '3')
    await new Promise((resolve) => setTimeout(resolve))
    q('#hello').textContent = 'Three'
    press(field, 'Enter')
    expect(rowText()).toBe('Hello you')
  })

  it('is not read for every repeat of a key held down', () => {
    list()
    const field = q('input')
    field.focus()
    const evaluate = vi.spyOn(document, 'evaluate')
    const init = { key: 'a', bubbles: true }
    field.dispatchEvent(new KeyboardEvent('keydown', init))
    const once = evaluate.mock.calls.length
    for (let i = 0; i < 20; i++) {
      field.dispatchEvent(new KeyboardEvent('keydown', { ...init, repeat: true }))
      fire(field, 'beforeinput')
    }
    const held = evaluate.mock.calls.length
    evaluate.mockRestore()
    fire(field, 'keyup')
    expect(once).toBeGreaterThan(0)
    expect(held).toBe(once)
  })

  it('is not known by the chosen option of a select shown beside it', () => {
    document.body.innerHTML = `<ul><li><select><option>Small</option><option>Large</option></select><span>Small</span></li>
      <li><select><option>Small</option><option>Large</option></select><span>Other</span></li></ul>`
    const select = q<HTMLSelectElement>('select')
    select.value = 'Large'
    q('span').textContent = 'Large'
    fire(select, 'change')
    expect(lastElement()?.locator).toMatchObject({ by: 'css', positional: true })
  })
})

describe('a check on a cell found by its own text', () => {
  it('carries the pick without rows', () => {
    document.body.innerHTML =
      '<table><tbody><tr><td>Ada</td><td>Pending</td></tr><tr><td>Grace</td><td>Pending</td></tr></tbody></table>'
    fire(q('td:nth-child(2)'), 'contextmenu')
    const request = assertionRequestFrom(sent.pop()![1])!
    expect(request.locator).toMatchObject({ by: 'within', inner: { by: 'text', text: 'Pending' } })
    expect(request.plain).toMatchObject({
      strategy: 'css',
      locator: { by: 'css', positional: true }
    })
  })
})

describe('a checkbox or radio button', () => {
  /** What was recorded, one line for each step. */
  const steps = (): string[] =>
    sent
      .filter(([channel]) => channel === 'recorder-event')
      .map(([, event]) => {
        const { key, values } = describeStep(recorderEventToStep(event as RecorderEventData)!)
        return englishText(key, values)
      })
  const press = (selector: string): void => q<HTMLElement>(selector).click()

  it.each(['checkbox', 'radio'])('is one click for a %s', (type) => {
    document.body.innerHTML = `<input type="${type}" aria-label="News">`
    press('input')
    expect(q('input').checked).toBe(true)
    expect(steps()).toEqual(['Click "News"'])
  })

  it.each([
    ['around it', '<label>News <input type="checkbox"></label>'],
    ['elsewhere', '<label for="n">News</label><input id="n" type="checkbox">']
  ])('is one click for a click on its label %s', (_where, html) => {
    document.body.innerHTML = html
    press('label')
    expect(q('input').checked).toBe(true)
    expect(steps()).toEqual(['Click "News"'])
    expect(lastElement()?.locator).toMatchObject({ by: 'text', text: 'News' })
  })

  it('is each click when the box follows its label at once', async () => {
    document.body.innerHTML = '<label for="n">News</label><input id="n" type="checkbox">'
    press('label')
    await new Promise((resolve) => setTimeout(resolve))
    press('input')
    expect(steps()).toHaveLength(2)
  })

  it('is recorded after a label whose click the page stopped', async () => {
    document.body.innerHTML = '<label for="n">News</label><input id="n" type="checkbox">'
    q('label').addEventListener('click', (event) => event.preventDefault())
    press('label')
    await new Promise((resolve) => setTimeout(resolve))
    press('input')
    expect(steps()).toHaveLength(2)
  })

  describe('with a label found by its position', () => {
    const html = '<label><input type="checkbox" aria-label="News"><b></b></label><b></b>'

    /** Lays the box out, with `top` being what is on top at its centre. */
    const layOut = (top: string): void => {
      q('input').getBoundingClientRect = (): DOMRect => new DOMRect(0, 0, 13, 13)
      document.elementFromPoint = (x, y): Element | null => (x === 6.5 && y === 6.5 ? q(top) : null)
    }
    afterEach(() => Reflect.deleteProperty(document, 'elementFromPoint'))

    it('is clicked by its label when something else is on top of it', () => {
      document.body.innerHTML = html
      layOut('b')
      press('b')
      expect(lastElement()?.locator).toMatchObject(positional)
    })

    it('is clicked by its label when it is in something transparent', () => {
      document.body.innerHTML = `<div style="opacity:0">${html}</div>`
      layOut('input')
      press('b')
      expect(lastElement()?.locator).toMatchObject(positional)
    })

    it('is clicked itself when it can be', () => {
      document.body.innerHTML = html
      layOut('input')
      press('b')
      expect(steps()).toEqual(['Click "News"'])
      expect(lastElement()?.locator).toMatchObject({ by: 'role', role: 'checkbox' })
    })

    it('is clicked by its label when it is hidden behind a drawn one', () => {
      document.body.innerHTML = html
      press('b')
      expect(steps()).toHaveLength(1)
      expect(lastElement()?.locator).toMatchObject(positional)
    })
  })

  it.each([
    ['a link', '<a href="#terms">terms</a>', 'a'],
    ['an icon in a button', '<button type="button"><i></i></button>', 'i'],
    ['another field', '<input class="other">', '.other']
  ])('is not what a click on %s in its label is about', (_what, inner, selector) => {
    document.body.innerHTML = `<label><input type="checkbox" aria-label="Agree">${inner}</label><p>${inner}</p>`
    const box = q('input')
    box.getBoundingClientRect = (): DOMRect => new DOMRect(0, 0, 13, 13)
    document.elementFromPoint = (): Element => box
    fire(q(selector), 'click', { cancelable: true })
    Reflect.deleteProperty(document, 'elementFromPoint')
    expect(lastElement()?.value).not.toMatch(/checkbox|Agree/)
  })

  it('is one click for something focusable in its label, which Chromium passes on', () => {
    document.body.innerHTML = '<label><input type="checkbox"><b tabindex="0">News</b></label>'
    fire(q('b'), 'click', { cancelable: true })
    fire(q('input'), 'click', { cancelable: true })
    expect(steps()).toEqual(['Click "News"'])
  })

  it('leaves the other fields as they were', () => {
    document.body.innerHTML = '<label>Size <input type="range" aria-label="Size"></label>'
    fire(q('input'), 'change')
    expect(steps()).toEqual(['Type "50" into "Size"'])
  })
})

describe('an icon in a button or link', () => {
  const inAda = (inner: object): object => ({
    by: 'within',
    container: { role: 'row', text: 'Ada' },
    inner
  })

  it.each([
    ['a path in an svg', `<button aria-label="Remove">${svg}</button>`, 'path', 'button'],
    ['a use in an svg', '<button title="Remove"><svg><use/></svg></button>', 'use', 'button'],
    ['an image with alt', '<button><img alt="Remove"></button>', 'img', 'button'],
    ['an image without', '<button aria-label="Remove"><img></button>', 'img', 'button'],
    ['an empty i', '<button aria-label="Remove"><i></i></button>', 'i', 'button'],
    ['an icon in a link', '<a href="#x" aria-label="Remove"><i></i></a>', 'i', 'link'],
    ['a button by role', `<div role="button" aria-label="Remove">${svg}</div>`, 'path', 'button']
  ])('records it for %s', (_what, cell, icon, role) => {
    rows(cell)
    expect(click(icon)).toBe('Click "Remove" in the row with "Ada"')
    expect(lastElement()?.locator).toEqual(inAda({ by: 'role', role, name: 'Remove' }))
  })

  it('records it outside rows', () => {
    document.body.innerHTML = `<button aria-label="Remove">${svg}</button>`
    expect(click('path')).toBe('Click "Remove"')
    expect(lastElement()?.locator).toMatchObject({ by: 'role', name: 'Remove' })
  })

  it('records the only button of the row without a name', () => {
    rows(`<button>${svg}</button>`)
    expect(click('path')).toBe('Click the button in the row with "Ada"')
  })

  it.each([
    ['one of two nameless buttons', `<button>${svg}</button><button>${svg}</button>`],
    ['a disabled button', `<button disabled aria-label="Remove">${svg}</button>`],
    ['no button', `<span>${svg}</span>`],
    ['a button that is itself drawn', '<svg><g role="button" aria-label="Go"><path/></g></svg>']
  ])('stays the icon in %s', (_what, cell) => {
    rows(cell)
    click('path')
    expect(lastElement()?.value).toMatch(/path/)
    expect(lastElement()?.label).toBeUndefined()
    expect(lastElement()?.locator).toMatchObject(positional)
  })

  const fav = `<div class="fav">${svg}</div>`
  it.each([
    ['a heart in a product link', `<a href="#p" aria-label="Red shoes"><img>${fav}</a>`],
    [
      'a heart beside an image that has no size yet',
      `<a href="#p" aria-label="Hat"><img style="overflow:clip;width:0;height:0">${fav}</a>`
    ],
    ['a heart with a handler', `<a href="#p" aria-label="Shoes"><div onclick="">${svg}</div></a>`],
    [
      'a switch in a button by role',
      `<div role="button" aria-label="Wifi"><span role="switch">${svg}</span></div>`
    ],
    ['a checkbox in a link', `<a href="#p" aria-label="Pdf"><b role="checkbox">${svg}</b></a>`],
    ['a focusable part of a button', `<button aria-label="Go"><i tabindex="0">${svg}</i></button>`],
    ['a link with text that may be off-screen', `<a href="#p" aria-label="Go">${svg}<b>Go</b></a>`]
  ])('stays the icon for %s', (_what, cell) => {
    rows(cell)
    click('path')
    expect(lastElement()?.value).toMatch(/path/)
    expect(lastElement()?.locator).toMatchObject(positional)
  })

  it('stays the remove icon of a chip', () => {
    document.body.innerHTML = `<div role="button" aria-label="Tag Ada">Ada <span class="x">${svg}</span></div>`
    click('path')
    expect(lastElement()?.locator).toMatchObject(positional)
  })

  const clipped = 'position:absolute;width:1px;height:1px;overflow:hidden'
  it.each([
    ['a link with clipped text', `<a href="#p">${svg}<span style="${clipped}">Remove</span></a>`],
    [
      'a link with text that is not shown',
      `<a href="#p" aria-label="Remove">${svg}<span style="display:none">New</span></a>`
    ],
    ['a link with a titled icon', `<a href="#p"><img alt="Remove"></a>`],
    ['an img role on the icon', `<a href="#p" aria-label="Remove"><i role="img"></i></a>`],
    ['a native button with text', `<button>${svg}<span>Remove</span></button>`]
  ])('records %s', (_what, cell) => {
    rows(cell)
    click('a > *, button > *')
    expect(lastElement()?.locator).toMatchObject(inAda({ by: 'role', name: 'Remove' }))
  })

  it('stays a field in something with the role of a button', () => {
    rows(
      '<div role="button" aria-label="Pick"><input type="checkbox"><input type="checkbox"></div>'
    )
    click('input')
    expect(lastElement()?.value).toMatch(/input/)
  })

  it('stays the text that records well', () => {
    document.body.innerHTML = '<button aria-label="Send now"><span>Send</span></button>'
    click('span')
    expect(lastElement()?.locator).toEqual({ by: 'text', text: 'Send' })
  })

  it('is the button for a re-picked step, and the icon for a check', () => {
    rows(`<button aria-label="Remove">${svg}</button>`)
    const button = inAda({ by: 'role', role: 'button', name: 'Remove' })
    expect(pickFor('path')).toMatchObject({ locator: button, ariaLabel: 'Remove' })
    const icon = pickFor('path', 'assert')
    expect(icon.locator).toMatchObject(positional)
    expect(icon.ariaLabel).toBeUndefined()
    fire(q('path'), 'contextmenu', { cancelable: true })
    expect(sent.pop()).toMatchObject(['show-assertion-context-menu', { locator: positional }])
  })
})

// Last: for a moment after a pick, clicks are swallowed
describe('a field picked again', () => {
  it('has no number either for a step picked again, which may be one that types', () => {
    cart('4.00 EUR', 'Rose tea for 4.00')
    expect(pickFor('input').locator).toMatchObject({ by: 'css', positional: true })
    const container = { role: 'row', text: 'Rose tea for 4.00' }
    expect(pickFor('input', 'assert').locator).toMatchObject({ by: 'within', container })
  })

  it.each([
    ['a text', '<p>Pending</p>', 'p', { by: 'text' }],
    ['a name from its text', '<button>Follow</button>', 'button', { by: 'role' }]
  ])('comes with a pick that does without %s', (_what, html, selector, by) => {
    document.body.innerHTML = html
    const { locator, plain } = pickFor(selector)
    expect(locator).toMatchObject(by)
    expect(plain).toMatchObject({ strategy: 'css', locator: { by: 'css' } })
  })

  it('comes with one pick when its name is not its text', () => {
    document.body.innerHTML = '<button aria-label="Follow">+</button>'
    expect(pickFor('button').plain).toBeUndefined()
  })
})

describe('a field that shows its password', () => {
  it('is recorded and picked as a password field', () => {
    document.body.innerHTML = '<input type="password" id="pw"><button>Show</button>'
    const field = q('#pw')
    q('button').addEventListener('click', () => (field.type = 'text'))
    fire(q('button'), 'click', { cancelable: true })
    edit(field, 'hunter2')
    fire(field, 'change')
    expect(pickFor('#pw')).toMatchObject({ secret: true })
    const typed = sent.filter(([, event]) => (event as { action?: string }).action === 'type')
    expect(typed).toHaveLength(1)
    expect(typed[0][1]).toMatchObject({ secret: true })
    expect(JSON.stringify(sent)).not.toContain('hunter2')
  })
})
