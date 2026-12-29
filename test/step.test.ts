import { describe, it, expect } from 'vitest'
import { isStep, isLocator, isWeakLocator } from '../src/shared/types/step'

const el = { strategy: 'css', value: '#a' }
const onPhone = (os: string): object => ({ strategy: 'xpath', value: '//a', os })
const swipe = { id: '1', kind: 'swipe', direction: 'up' }

describe('isStep', () => {
  it.each([
    { id: '1', kind: 'navigate', url: 'http://x' },
    { id: '1', kind: 'click', element: el },
    { id: '1', kind: 'type', element: el, text: 'hi' },
    { id: '1', kind: 'type', element: el, text: '', secret: true },
    {
      id: '1',
      kind: 'type',
      element: el,
      text: '',
      secret: true,
      secretName: 'RAIDER_SECRET_LOGIN'
    },
    { id: '1', kind: 'type', element: el, text: '', secret: true, secretName: 'RAIDER_SECRET_1' },
    { id: '1', kind: 'pressKey', element: el, key: 'Enter' },
    { id: '1', kind: 'wait', element: el, until: 'visible' },
    { id: '1', kind: 'assert', check: 'displayed', element: el },
    { id: '1', kind: 'assert', check: 'titleEquals', expected: 'T' },
    { id: '1', kind: 'switchFrame' },
    { id: '1', kind: 'switchFrame', element: { ...el, label: 'f' } },
    { id: '1', kind: 'custom', code: 'puts 1' },
    { ...swipe, os: 'android', element: onPhone('android'), closesKeyboard: true },
    { id: '1', kind: 'scrollTo', element: onPhone('android'), closesKeyboard: true }
  ])('accepts %j', (s) => expect(isStep(s)).toBe(true))

  it.each([
    { kind: 'nope' },
    { id: '1', kind: 'nope' },
    { kind: 'navigate', url: 'x' },
    { id: '1', kind: 'navigate' },
    { id: '1', kind: 'click' },
    { id: '1', kind: 'click', element: { strategy: 'name', value: 'a' } },
    { id: '1', kind: 'click', element: { strategy: 'id', value: 3 } },
    { id: '1', kind: 'type', element: el },
    { id: '1', kind: 'type', element: el, text: '', secret: 'yes' },
    { id: '1', kind: 'type', element: el, text: 'hunter2', secret: true },
    { id: '1', kind: 'type', element: el, text: '', secret: true, secretName: 'admin pw' },
    { id: '1', kind: 'type', element: el, text: 'x', secretName: 'RAIDER_SECRET_1' },
    // Only RAIDER_SECRET_ variables: anything else could read a real credential
    { id: '1', kind: 'type', element: el, text: '', secret: true, secretName: 'GITHUB_TOKEN' },
    { id: '1', kind: 'type', element: el, text: '', secret: true, secretName: 'RAIDER_TOKEN' },
    { id: '1', kind: 'type', element: el, text: '', secret: true, secretName: 'RAIDER_SECRET' },
    { id: '1', kind: 'wait', element: el, until: 'gone' },
    { id: '1', kind: 'assert', check: 'bogus' },
    { id: '1', kind: 'assert', check: 'textEquals', expected: 5 },
    { id: '1', kind: 'assert', check: 'displayed' },
    { id: '1', kind: 'assert', check: 'textEquals', element: el },
    { id: '1', kind: 'assert', check: 'textIncludes', expected: 'x' },
    { id: '1', kind: 'assert', check: 'valueEquals', element: el },
    { id: '1', kind: 'assert', check: 'titleEquals' },
    { id: '1', kind: 'assert', check: 'urlIncludes' },
    { id: '1', kind: 'switchFrame', element: 'x' },
    { id: '1', kind: 'custom', code: 1 },
    { ...swipe, os: 'android', element: onPhone('android'), closesKeyboard: 'x' },
    { ...swipe, os: 'ios', closesKeyboard: true },
    { id: '1', kind: 'scrollTo', element: onPhone('ios'), closesKeyboard: true },
    'page.click',
    null,
    undefined,
    42
  ])('rejects %j', (s) => expect(isStep(s)).toBe(false))
})

const goodLocators = [
  { by: 'role', role: 'button', name: 'Log in' },
  { by: 'role', role: 'tab', name: 'Billing' },
  { by: 'role', role: 'button', name: 'Save', nameFrom: 'content' },
  { by: 'role', role: 'button', name: 'Close', nameFrom: 'aria-label' },
  { by: 'role', role: 'textbox', name: 'Email', nameFrom: 'other' },
  { by: 'role', role: 'button', name: 'Save', nameFrom: 'content', tag: 'button' },
  { by: 'label', text: 'Email' },
  { by: 'testId', attribute: 'data-testid', value: 'submit' },
  { by: 'text', text: 'Sign up' },
  { by: 'id', value: 'login' },
  { by: 'css', value: '.btn', positional: false },
  { by: 'css', value: 'li:nth-child(2)', positional: true },
  { by: 'xpath', value: '//a[1]' }
]

const inRow = { role: 'row', text: 'Ada' }
const innerButton = { by: 'role', role: 'button', name: 'Remove' }
goodLocators.push(
  ...[
    { by: 'within', container: inRow, inner: null },
    { by: 'within', container: { role: 'listitem', text: 'a'.repeat(80) }, inner: innerButton },
    { by: 'within', container: inRow, inner: { by: 'role', role: 'checkbox' } },
    { by: 'within', container: inRow, inner: { by: 'testId', attribute: 'data-cy', value: 'x' } },
    { by: 'within', container: inRow, inner: { by: 'text', text: 'Active' } }
  ].map((l) => l as never)
)

const badLocators = [
  { by: 'within', container: inRow },
  { by: 'within', inner: null },
  { by: 'within', container: { role: 'article', text: 'Ada' }, inner: null },
  { by: 'within', container: { role: 'row', text: '' }, inner: null },
  { by: 'within', container: { role: 'row', text: '  ' }, inner: null },
  { by: 'within', container: { role: 'row', text: 'Ada\nb' }, inner: null },
  { by: 'within', container: { role: 'row', text: 'a'.repeat(81) }, inner: null },
  { by: 'within', container: { role: 'row', text: 3 }, inner: null },
  { by: 'within', container: inRow, inner: { by: 'role', role: 'nope' } },
  { by: 'within', container: inRow, inner: { by: 'role', role: 'constructor' } },
  { by: 'within', container: inRow, inner: { by: 'role', role: 'button', name: '' } },
  { by: 'within', container: inRow, inner: { by: 'text', text: '' } },
  { by: 'within', container: inRow, inner: { by: 'testId', value: 'x' } },
  { by: 'within', container: inRow, inner: { by: 'css', value: '.x', positional: false } },
  { by: 'within', container: inRow, inner: { by: 'within', container: inRow, inner: null } },
  null,
  'role',
  {},
  { by: 'nope', value: 'x' },
  { by: 'role', role: 'button' },
  { by: 'role', role: '', name: 'x' },
  { by: 'role', role: 'button', name: '' },
  { by: 'role', role: 'button', name: 'x', nameFrom: 'title' },
  { by: 'role', role: 'button', name: 'x', nameFrom: null },
  { by: 'role', role: 'button', name: 'x', tag: '' },
  { by: 'role', role: 'button', name: 'x', tag: 3 },
  { by: 'label', text: '' },
  { by: 'label' },
  { by: 'testId', attribute: '', value: 'x' },
  { by: 'testId', attribute: 'data-testid', value: '' },
  { by: 'text', text: '' },
  { by: 'id', value: '' },
  { by: 'css', value: '.x' },
  { by: 'css', value: '.x', positional: 'yes' },
  { by: 'css', value: '', positional: false },
  { by: 'xpath', value: '' }
]

describe('isLocator', () => {
  it.each(goodLocators)('accepts %j', (l) => expect(isLocator(l)).toBe(true))
  it.each(badLocators)('rejects %j', (l) => expect(isLocator(l)).toBe(false))
})

describe('isStep with a locator', () => {
  it('accepts an element with a valid locator', () => {
    const loc = { by: 'role', role: 'button', name: 'Log in' }
    expect(isStep({ id: '1', kind: 'click', element: { ...el, locator: loc } })).toBe(true)
  })
  it('accepts an element without a locator', () => {
    expect(isStep({ id: '1', kind: 'click', element: el })).toBe(true)
  })
  it('rejects an element with a malformed locator', () => {
    const element = { ...el, locator: { by: 'role', role: 'button' } }
    expect(isStep({ id: '1', kind: 'click', element })).toBe(false)
  })
  it('accepts a boolean region flag and rejects any other value', () => {
    expect(isStep({ id: '1', kind: 'click', element: { ...el, region: true } })).toBe(true)
    expect(isStep({ id: '1', kind: 'click', element: { ...el, region: false } })).toBe(true)
    expect(isStep({ id: '1', kind: 'click', element: { ...el, region: 'yes' } })).toBe(false)
    expect(isStep({ id: '1', kind: 'click', element: { ...el, region: 1 } })).toBe(false)
  })
})

describe('isWeakLocator', () => {
  it('is true for positional css and xpath', () => {
    expect(isWeakLocator({ by: 'css', value: 'li:nth-child(2)', positional: true })).toBe(true)
    expect(isWeakLocator({ by: 'xpath', value: '//a[1]' })).toBe(true)
  })
  it('is false for everything else and for undefined', () => {
    expect(isWeakLocator({ by: 'css', value: '.x', positional: false })).toBe(false)
    expect(isWeakLocator({ by: 'id', value: 'x' })).toBe(false)
    const container = { role: 'row', text: 'Ada' } as const
    expect(isWeakLocator({ by: 'within', container, inner: null })).toBe(false)
    expect(isWeakLocator({ by: 'role', role: 'button', name: 'x' })).toBe(false)
    expect(isWeakLocator(undefined)).toBe(false)
  })
})
