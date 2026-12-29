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
    expect(fieldValue(input)).toEqual({ value: 'me@example.com', reused: false })
  })

  it('sends only a secret flag for a password field, never its value', () => {
    const input = field('<input type="password">')
    input.value = 'hunter2'
    expect(fieldValue(input)).toEqual({ secret: true, reused: false })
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
    expect(fieldValue(input('#pw'))).toEqual({ secret: true, reused: false })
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
    expect(fieldValue(reused)).toEqual({ value: 'Berlin', reused: true })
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

  describe('with a password in it', () => {
    const [clickOn, type] = [
      (): void => document.querySelector('button')!.click(),
      (value: string): void => {
        input('input').dispatchEvent(new Event('beforeinput', { bubbles: true }))
        input('input').value = value
        input('input').dispatchEvent(new Event('input', { bubbles: true }))
      }
    ]
    const page = (names = ''): void => {
      show(`<label for="one">Password <span>Show</span></label>
        <input type="password" id="one" ${names}><button>Go</button>`)
      type('hunter2')
      clickOn()
      input('input').type = 'text'
    }
    const label = (text: string): void => void (document.querySelector('label')!.textContent = text)

    it('is still secret when the page keeps it, whatever the field is called', () => {
      page('aria-label="Password, hidden"')
      label('Password Hide')
      input('input').setAttribute('aria-label', 'Password, shown')
      expect(isSecretField(input('input'))).toBe(true)
      // What the page says of it goes on changing
      type('hunter')
      label('Password Hide Too short')
      type('hunter2hunter2')
      expect(fieldValue(input('input'))).toMatchObject({ secret: true, reused: false })
      // Emptied to type it again
      type('')
      type('other')
      expect(isSecretField(input('input'))).toBe(true)
    })

    it('is still secret when nothing names it', () => {
      show('<input type="password"><button>Show</button>')
      type('hunter2')
      clickOn()
      input('input').type = 'text'
      expect(isSecretField(input('input'))).toBe(true)
    })

    it.each(['', 'Berlin'])('is another field when the page puts "%s" there', (content) => {
      page()
      input('input').value = content
      type('Hamburg')
      expect(fieldValue(input('input'))).toMatchObject({ value: 'Hamburg', reused: true })
      // Also when the same is typed there: what was in it before is forgotten
      type('hunter2')
      expect(isSecretField(input('input'))).toBe(false)
      // And a password field again when the page says so
      input('input').type = 'password'
      expect(isSecretField(input('input'))).toBe(true)
    })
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
