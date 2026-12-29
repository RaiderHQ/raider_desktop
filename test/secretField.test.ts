import { describe, it, expect, beforeEach } from 'vitest'
import { fieldValue, isSecretField, watchSecretFields } from '../src/preload/secretField'

const field = (html: string): HTMLInputElement => {
  document.body.innerHTML = html
  return document.body.firstElementChild as HTMLInputElement
}

describe('isSecretField', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it.each([
    '<input type="password">',
    '<input type="PASSWORD">',
    '<input type="text" autocomplete="current-password">',
    '<input type="text" autocomplete="section-login new-password">'
  ])('flags %s', (html) => expect(isSecretField(field(html))).toBe(true))

  it.each([
    '<input type="text">',
    '<input type="email" autocomplete="username">',
    '<textarea></textarea>',
    '<select><option>a</option></select>'
  ])('does not flag %s', (html) => expect(isSecretField(field(html))).toBe(false))
})

describe('fieldValue', () => {
  it('sends the value of an ordinary field', () => {
    const input = field('<input type="text">')
    input.value = 'me@example.com'
    expect(fieldValue(input)).toEqual({ value: 'me@example.com' })
  })

  it('sends only a secret flag for a password field, never its value', () => {
    const input = field('<input type="password">')
    input.value = 'hunter2'
    expect(fieldValue(input)).toEqual({ secret: true })
  })
})

describe('a field that shows its password', () => {
  const [user, pw] = [
    '<input id="user" name="user" placeholder="Type here">',
    '<input id="pw" name="pass" type="password" placeholder="Type here">'
  ]
  const show = (html: string): void => void (document.body.innerHTML = html)
  const input = (selector: string): HTMLInputElement => document.querySelector(selector)!

  beforeEach(() => {
    watchSecretFields(window)
    show(user + pw + '<button>Show</button>')
    document.querySelector('button')!.click()
  })

  it('is still secret once its type changed', () => {
    input('#pw').type = 'text'
    input('#pw').value = 'hunter2'
    expect(isSecretField(input('#pw'))).toBe(true)
    expect(fieldValue(input('#pw'))).toEqual({ secret: true })
    expect(isSecretField(input('#user'))).toBe(false)
  })

  it('is still secret when the page put another one in its place', () => {
    show(user + '<input name="pass" type="text" placeholder="Type here">')
    expect(isSecretField(input('[name=pass]'))).toBe(true)
    // It shares only what more than one field was called
    expect(isSecretField(input('#user'))).toBe(false)
  })

  it.each(['aria-label="Password"', 'placeholder="Password"'])(
    'is still secret with only %s',
    (name) => {
      show(`<input type="password" ${name}><button>Show</button>`)
      document.querySelector('button')!.click()
      input('input').type = 'text'
      expect(isSecretField(input('input'))).toBe(true)
    }
  )

  it.each([
    ['id', 'city'],
    ['name', 'city'],
    ['placeholder', 'Your city'],
    ['aria-label', 'City']
  ])('is another field once the page changed its %s', (attribute, value) => {
    const reused = input('#pw')
    reused.type = 'text'
    reused.setAttribute(attribute, value)
    reused.value = 'Berlin'
    expect(fieldValue(reused)).toEqual({ value: 'Berlin' })
  })

  it.each(['for="same"', 'id="words"'])('is another field once its label (%s) changed', (at) => {
    show(`<label ${at}>Password</label>
      <input id="same" type="password" aria-labelledby="words"><button>Next</button>`)
    document.querySelector('button')!.click()
    input('input').type = 'text'
    expect(isSecretField(input('input'))).toBe(true)
    document.querySelector('label')!.textContent = 'City'
    expect(isSecretField(input('input'))).toBe(false)
  })

  it.each(['email', 'search', 'tel', 'url', 'number'])(
    'is another field once it is one for %s',
    (type) => {
      input('#pw').type = type
      expect(isSecretField(input('#pw'))).toBe(false)
    }
  )

  it.each([
    ['nothing names', '<input type="password">', '<input>'],
    [
      'only the placeholder names',
      '<input type="password" placeholder="Type here">',
      '<input placeholder="Type here">'
    ],
    ['the framework names', '<input type="password" id=":r1:">', '<input type="text" id=":r1:">']
  ])('is not taken for a later one that %s', (_what, before, after) => {
    show(before + '<button>Next</button>')
    document.querySelector('button')!.click()
    show(after)
    expect(isSecretField(input('input'))).toBe(false)
  })

  it('is not taken for the next one in the same element, without any name', () => {
    show('<input type="password"><button>Next</button>')
    document.querySelector('button')!.click()
    input('input').type = 'text'
    expect(isSecretField(input('input'))).toBe(false)
  })

  it('is not mistaken for a box to tick', () => {
    show('<input type="checkbox" name="pass">')
    expect(isSecretField(input('input'))).toBe(false)
  })

  it('is looked for before the page reacts to a click', () => {
    show('<input id="later" type="password"><button>Show</button>')
    const button = document.querySelector('button')!
    button.onclick = (): void => void (input('#later').type = 'text')
    button.click()
    expect(isSecretField(input('#later'))).toBe(true)
  })
})
