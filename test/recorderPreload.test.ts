import { describe, it, expect, vi, beforeEach } from 'vitest'
import { recorderEventToStep } from '../src/main/handlers/recording/recorderEvent'
import { assertionRequestFrom } from '../src/main/handlers/recording/pickMode'
import type { RecorderEventData } from '../src/main/handlers/recording/recorderEvent'
import type { ElementTarget } from '../src/shared/types/step'

vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() },
  Menu: { buildFromTemplate: vi.fn() },
  ipcRenderer: {
    invoke: async (): Promise<unknown> => (await waitForProject, { rowLocators: true }),
    send: (channel: string, data: unknown): unknown => sent.push([channel, data]),
    on: vi.fn()
  }
}))
vi.mock('../src/main/handlers/appState', () => ({ appState: {} }))

interface Hoisted {
  sent: [string, unknown][]
  waitForProject: Promise<void>
  projectKnown: () => void
}
const { sent, waitForProject, projectKnown } = vi.hoisted((): Hoisted => {
  let projectKnown = (): void => {}
  const waitForProject = new Promise<void>((resolve) => (projectKnown = resolve))
  return { sent: [], waitForProject, projectKnown: (): void => projectKnown() }
})

const q = <T extends Element = HTMLInputElement>(selector: string): T =>
  document.querySelector<T>(selector)!
const fire = (el: Element, type: string, init: EventInit = {}): boolean =>
  el.dispatchEvent(new Event(type, { bubbles: true, ...init }))
const press = (el: Element, key: string): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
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

// First, while the project's settings are still on their way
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
