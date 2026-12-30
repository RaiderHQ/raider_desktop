import { describe, expect, it } from 'vitest'
import {
  findsPassword,
  isPasswordCaption,
  isPasswordFieldName,
  withoutFound
} from '@shared/passwordCode'

const check = (given: string, matcher = "eq('nope')"): string => `expect(${given}).to ${matcher}`

describe('findsPassword', () => {
  it.each([
    // The name says password
    'login_page.password_field.text',
    'user.password',
    'login_page.pass_field',
    'login_page.pinField.text',
    "find(accessibility_id: 'Password')",
    "find(id: 'user-pin').text",
    'login_page.password_confirmation.text.strip',
    // Nothing says what is in the field
    "field.attribute('value')",
    'input.attribute(:value)',
    "element.dom_attribute('value')",
    "find(id: 'x').property('value')",
    "field['value']",
    'field[:value]',
    'input.value.strip',
    'login_page.pin.value',
    "\n  field.attribute('value')\n"
  ])('hides %s', (given) => expect(findsPassword(check(given))).toBe(true))

  it.each([
    // Something else
    "email_field.attribute('value')",
    "email_field['value']",
    "find(id: 'email').attribute('value')",
    "quantity.attribute('value')",
    'coupon.value',
    'price.value',
    'cookie.value',
    'login_page.secretary_name.text',
    'map.pin',
    'map.pin.text',
    'page.password_requirements.text',
    'page.password_policy.text',
    'page.password_warning.text',
    "find(css: '.password-tooltip').text",
    "find(css: '#forgot-password').text",
    'login_page.password_error.text',
    // A question about the field
    'password_field.visible?',
    'password_field.displayed?',
    "password_field.attribute('type')",
    "password_field['type']",
    "password_field.attribute('placeholder')",
    // Text of a page
    'page.title',
    "find(id: 'x').text",
    'shown'
  ])('leaves %s', (given) => expect(findsPassword(check(given))).toBe(false))

  it('judges what is checked, not what is wanted', () => {
    expect(findsPassword(check('login_page.message', "have_text('Wrong password')"))).toBe(false)
    expect(findsPassword(check('field', "have_attributes(value: 'nope')"))).toBe(true)
    expect(findsPassword(check('email_field', "have_attributes(value: 'nope')"))).toBe(false)
    expect(findsPassword(check('field', "have_attributes(type: 'password')"))).toBe(false)
    expect(findsPassword("password_field.send_keys('x')")).toBe(false)
  })

  it('looks up what a variable is set to', () => {
    const above = ["field = find(id: 'password')", 'total = cart.total', 'shown = field.text']
    expect(findsPassword(check('shown'), above)).toBe(true)
    expect(findsPassword(check('field'), above)).toBe(true)
    expect(findsPassword(check('total'), above)).toBe(false)
    expect(findsPassword(check('shown'), [...above, 'shown = total'])).toBe(false)
    const value = "find(id: 'x').attribute('value')"
    expect(findsPassword(check('shown'), [`shown = ${value}`])).toBe(true)
    expect(findsPassword(check('shown'), [`let(:shown) { ${value} }`])).toBe(true)
    expect(findsPassword("is_expected.to eq('nope')", [`subject { ${value} }`])).toBe(true)
    expect(findsPassword(check('email.value'), ["email = find(id: 'x')"])).toBe(false)
    expect(findsPassword(check('a'), ["field = find(id: 'email')", 'a = field.value'])).toBe(false)
  })
})

describe('isPasswordFieldName', () => {
  it.each([
    'com.android.settings:id/password',
    'password-input',
    'passwordEditText',
    'password_entry',
    'login.password',
    // The screen is about a forgotten one, the field is for the new one
    'forgotPassword.newPassword',
    'com.app:id/pin_entry',
    'change_password_input',
    'change_password_new_password',
    'reset_password_field',
    'password_login',
    'password_signup',
    'pin'
  ])('takes the id %s for one', (id) => expect(isPasswordFieldName(id, 'id')).toBe(true))

  it.each([
    'com.password.manager:id/email',
    'com.app:id/username',
    'password_hint',
    'forgot_password_email',
    'search_password',
    'map_pin_name',
    'password_type',
    'change_password',
    'reset_password_email_field',
    'show_password_field',
    'password_min_length',
    'boarding_pass',
    'secretary',
    ''
  ])('does not take the id %s for one', (id) => expect(isPasswordFieldName(id, 'id')).toBe(false))

  it.each([
    'Password*, *required',
    'Password (at least 8 characters)',
    'Password (required)',
    'Password required',
    '* Password',
    'Enter your password here',
    'Type your password',
    'Enter a password for your account',
    'Password - at least 8 characters',
    'Password – required',
    'Password must be 8+ characters',
    'Confirm password',
    'New Password:',
    'Passcode',
    'PIN'
  ])('takes the words %s for one', (words) =>
    expect(isPasswordFieldName(words, 'words')).toBe(true)
  )

  it.each([
    'Email',
    'Search',
    'Search passwords',
    'Network name*',
    'Forgot password?',
    'Show password',
    'Password hint',
    'Hint for your password',
    'Password type',
    'Email for a password reset',
    'Hint for your password reset',
    'Wrong password',
    'Shipping PIN code',
    ''
  ])('does not take the words %s for one', (words) =>
    expect(isPasswordFieldName(words, 'words')).toBe(false)
  )
})

describe('isPasswordCaption', () => {
  it.each(['Password', 'Enter your password', 'Password*', 'New password'])(
    'takes %s for what a field says of itself',
    (text) => expect(isPasswordCaption(text)).toBe(true)
  )
  it.each([
    'password',
    'secret',
    'password123',
    'Password1',
    'correct horse password',
    'qzx7Wolf',
    'Paris',
    ''
  ])('takes %s for what somebody typed', (text) => expect(isPasswordCaption(text)).toBe(false))
})

describe('withoutFound', () => {
  const said = (message: string): string => withoutFound(message, '***')

  it.each([
    ['expected: "nope"\n     got: "a\\"b"', 'expected: "nope"\n     got: "***"'],
    [
      'expected #<E id="x"> to have text "nope", last seen "a" after 5s',
      'expected #<E id="x"> to have text "nope", last seen "***" after 5s'
    ],
    ['expected "a" to include "nope"', 'expected "***" to include "nope"'],
    ['expected `"a".empty?` to be truthy', 'expected `"***".empty?` to be truthy'],
    [
      'expected #<E> to have attributes {value: "n"} but had attributes {value: "a"}',
      'expected #<E> to have attributes {value: "n"} but had attributes {value: "***"}'
    ],
    [
      'got: "a\\nb"\nDiff:\n@@ -1 +1 @@\n-nope\n+a\n',
      'got: "***"\nDiff:\n@@ -1 +1 @@\n-nope\n+***\n'
    ]
  ])('takes only the value out of %j', (message, wanted) => expect(said(message)).toBe(wanted))

  it.each(['got: nil', 'got: 3', 'got: true', 'got: "true"', 'got: ""', 'Unable to locate "a"'])(
    'keeps %s',
    (message) => expect(said(message)).toBe(message)
  )
})
