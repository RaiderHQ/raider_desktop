import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import recorderEvent from '../src/main/handlers/recording/recorderEvent'
import { handleShowAssertionContextMenu } from '../src/main/handlers/recording/pickMode'
import { forgetPageSecrets } from '../src/main/handlers/recording/pageSecrets'
import { failureReason, shownMessage } from '../src/shared/failureReason'
import { fieldNote, isAboutSecret } from '../src/shared/fieldSecrecy'
import { foundText } from '../src/shared/foundText'
import type { Step } from '../src/shared/types/step'

// Forms as people meet them, through the recorder's own code: from the page to the test's step.

type Typed = Extract<Step, { kind: 'type' }>

const { steps, menu, appState } = vi.hoisted(() => {
  const steps: Step[] = []
  const send = (channel: string, data: Step): void => {
    if (channel === 'new-recorded-step') steps.push(data)
  }
  return {
    steps,
    menu: [] as string[],
    appState: {
      mainWindow: { webContents: { send } },
      recorderWebContentsId: 1,
      pickMode: false,
      pickModeEndedAt: 0
    }
  }
})

vi.mock('../src/main/handlers/appState', () => ({ appState }))
vi.mock('electron', () => ({
  webContents: { fromId: vi.fn() },
  Menu: {
    buildFromTemplate: (items: { label?: string }[]): object => {
      menu.splice(0, menu.length, ...items.flatMap(({ label }) => label ?? []))
      return { popup: vi.fn() }
    }
  },
  ipcRenderer: {
    invoke: async (): Promise<unknown> => ({ rowLocators: true }),
    send: (channel: string, data: never): void => {
      if (channel === 'recorder-event') recorderEvent(data)
      if (channel === 'show-assertion-context-menu') handleShowAssertionContextMenu(1, data)
    },
    on: vi.fn()
  }
}))
vi.mock('../src/main/handlers/mobile/recorder/recorder', () => ({
  setPhonePick: vi.fn(),
  stopPhoneRecording: vi.fn()
}))

await import('../src/preload/recorderPreload')

const q = (selector: string): HTMLInputElement => document.querySelector(selector)!
const show = (html: string): void => void (document.body.innerHTML = html)
const click = (selector: string): void => {
  for (const type of ['pointerdown', 'click'])
    q(selector).dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
}
/** Types as a user does; the step that comes of it */
const type = (selector: string, text: string): Typed => {
  const field = q(selector)
  field.focus()
  click(selector)
  field.value = text
  for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }))
  return steps.filter((step): step is Typed => step.kind === 'type').pop()!
}
const canCheckValue = (selector: string): boolean => {
  menu.length = 0
  q(selector).dispatchEvent(new Event('contextmenu', { bubbles: true, cancelable: true }))
  return menu.includes('Check its value is…')
}

/** Nothing about the field is lost, refused or hidden */
const isOrdinary = (selector: string, text: string): void => {
  const step = type(selector, text)
  expect(step).toMatchObject({ text })
  expect(step.secret).toBeUndefined()
  expect(canCheckValue(selector)).toBe(true)
  // Another step moves to it, or a check of it fails
  const { element } = step
  const check: Step = {
    id: 'c',
    kind: 'assert',
    check: 'valueEquals',
    element,
    expected: 'x',
    plainField: fieldNote(element)
  }
  const failure = {
    exceptionClass: 'RSpec::Expectations::ExpectationNotMetError',
    message: foundText(`expected <input> to have value "x", last seen "${text}" after 5.0s`)
  }
  expect(isAboutSecret(check, steps)).toBe(false)
  expect(failureReason(failure, check, 'it', steps)).toMatchObject({ actualValue: text })
  expect(shownMessage(failure, { step: check, steps })).toContain(text)
}
const isPassword = (selector: string): void => {
  const step = type(selector, 'hunter2hunter2')
  expect(step).toMatchObject({ text: '', secret: true })
  expect(canCheckValue(selector)).toBe(false)
  expect(JSON.stringify(steps)).not.toContain('hunter2')
}

beforeEach(() => {
  steps.length = 0
  forgetPageSecrets()
})
afterAll(forgetPageSecrets)

describe('ordinary forms', () => {
  it('logs in, also while the password is shown', () => {
    show(`<form><label for="user">Email</label><input id="user" type="email">
      <label for="pw">Password</label><input id="pw" type="password">
      <button type="button">Show</button></form>`)
    isOrdinary('#user', 'me@example.com')
    isPassword('#pw')
    click('button')
    q('#pw').type = 'text'
    isPassword('#pw')
    isOrdinary('#user', 'you@example.com')
  })

  it.each([
    ['label', (id: string, name: string): string => `<label>${name}<input id=":${id}:"></label>`],
    ['placeholder', (_id: string, name: string): string => `<input placeholder="${name}">`],
    ['aria-label', (_id: string, name: string): string => `<input aria-label="${name}">`],
    ['name', (id: string): string => `<input name="${id}">`],
    ['id', (id: string): string => `<input id="${id}">`],
    ['nothing', (): string => '<input>']
  ])('signs up, with fields that have only a %s', (_what, field) => {
    const secret = (html: string): string => html.replace('<input', '<input type="password"')
    show(`<form>
      <p>${field('first', 'First name')}</p><p>${field('mail', 'Email')}</p>
      <p>${secret(field('pw', 'Password'))}</p><p>${secret(field('pw2', 'Confirm password'))}</p>
      <p>${field('company', 'Company')}</p></form>`)
    const at = (n: number): string => `p:nth-of-type(${n}) input`
    isOrdinary(at(1), 'Ada')
    isOrdinary(at(2), 'ada@example.com')
    isPassword(at(3))
    isPassword(at(4))
    isOrdinary(at(5), 'Engines Ltd')
    isOrdinary(at(1), 'Grace')
  })

  it('fills in an address with every kind of field', () => {
    show(`<form><input id="pw" type="password">
      <label>Street<input></label><label>City<input type="text"></label>
      <label>Email<input type="email"></label><label>Phone<input type="tel"></label>
      <label>Website<input type="url"></label><label>Floor<input type="number"></label>
      <label>Find<input type="search"></label><label>Notes<textarea></textarea></label></form>`)
    isPassword('#pw')
    const values = ['Main St 1', 'Berlin', 'a@b.de', '030 1', 'https://a.de/', '3', 'pizza']
    values.forEach((value, i) => isOrdinary(`label:nth-of-type(${i + 1}) input`, value))
    isOrdinary('textarea', 'Ring twice')
  })

  it.each([
    '<input type="search" placeholder="Search">',
    '<input role="searchbox" aria-label="Search">',
    '<input name="q">'
  ])('searches with %s', (html) => {
    show(`${html}<input type="password" placeholder="Password">`)
    isPassword('[type=password]')
    isOrdinary('input', 'red shoes')
  })

  // React keeps the element and changes what is around it
  it.each([
    ['label', 'id="value"', '<label for="value">?</label>'],
    ['placeholder', 'placeholder="?"', ''],
    ['aria-label', 'aria-label="?"', ''],
    ['name', 'name="?"', ''],
    ['nothing', '', '']
  ])('goes through the steps of one form that uses one field: %s', (_what, names, label) => {
    const named = (html: string, name: string): string => html.replace('?', name)
    show(`<form>${named(label, 'Password')}<input type="password" ${named(names, 'Password')}>
      <button type="button">Next</button></form>`)
    isPassword('input')
    click('button')
    const field = q('input')
    field.type = 'text'
    field.value = ''
    for (const { name } of Array.from(field.attributes)) {
      if (field.getAttribute(name) === 'Password') field.setAttribute(name, 'City')
    }
    if (label) document.querySelector('label')!.textContent = 'City'
    isOrdinary('input', 'Berlin')
  })

  it.each(['id="value"', 'name="value"', 'aria-label="Your answer"'])(
    'goes to the next step when only the heading outside of the field changes: %s',
    (names) => {
      show(`<h1>Password</h1><input type="password" ${names}><button>Next</button>`)
      isPassword('input')
      click('button')
      document.querySelector('h1')!.textContent = 'City'
      Object.assign(q('input'), { type: 'text', value: '' })
      expect(type('input', 'Berlin')).toMatchObject({ text: 'Berlin' })
      expect(canCheckValue('input')).toBe(true)
    }
  )

  it.each([
    ['the same placeholder', 'placeholder="Type here"'],
    ['the same class', 'class="field"'],
    ['nothing', '']
  ])('goes on to a new page whose field has %s', (_what, names) => {
    show(`<form><input type="password" ${names}><button>Next</button></form>`)
    isPassword('input')
    show(`<form><input type="text" ${names}><button>Next</button></form>`)
    isOrdinary('input', 'Berlin')
  })
})
