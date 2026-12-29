import { describe, it, expect, vi, beforeEach } from 'vitest'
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
