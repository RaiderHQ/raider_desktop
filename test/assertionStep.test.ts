import { fieldNote } from '@shared/fieldSecrecy'
import {
  buildAssertionStep,
  pendingAssertionStep,
  assertionModalType
} from '@foundation/assertionStep'
import { isStep } from '@shared/types/step'
import type { ElementTarget, InnerLocator } from '@shared/types/step'

const el: ElementTarget = { strategy: 'id', value: 'greeting', label: 'Greeting' }

describe('buildAssertionStep', () => {
  it('builds a text-includes assertion with the expected text', () => {
    const step = buildAssertionStep('textIncludes', el, 'Hi')
    expect(step).toEqual({
      id: expect.any(String),
      kind: 'assert',
      check: 'textIncludes',
      element: el,
      expected: 'Hi'
    })
    expect(isStep(step)).toBe(true)
  })

  it('builds element-state assertions without an expected value', () => {
    const step = buildAssertionStep('displayed', el)
    expect(step).toEqual({
      id: expect.any(String),
      kind: 'assert',
      check: 'displayed',
      element: el
    })
    expect(isStep(step)).toBe(true)
  })

  it('builds page assertions without an element', () => {
    const step = buildAssertionStep('titleEquals', undefined, 'Home')
    expect(step).toEqual({
      id: expect.any(String),
      kind: 'assert',
      check: 'titleEquals',
      expected: 'Home'
    })
    expect(isStep(step)).toBe(true)
  })

  it('drops the element from page assertions', () => {
    expect(buildAssertionStep('urlIncludes', el, '/home')).not.toHaveProperty('element')
  })

  it('keeps an empty expected string', () => {
    expect(buildAssertionStep('valueEquals', el, '')).toMatchObject({ expected: '' })
  })

  it('gives every step a new id', () => {
    expect(buildAssertionStep('displayed', el).id).not.toBe(buildAssertionStep('displayed', el).id)
  })
})

describe('pendingAssertionStep', () => {
  it('keeps the note that a field is no password', () => {
    const element = { strategy: 'css', value: '#a' } as const
    const info = { pendingAssertion: 'valueEquals', element, text: 'a', plainField: true } as const
    expect(pendingAssertionStep(info, 'a')).toMatchObject({ plainField: fieldNote(element) })
    expect(pendingAssertionStep({ ...info, plainField: undefined }, 'a')).not.toHaveProperty(
      'plainField'
    )
  })

  const inRow = (inner: InnerLocator | null): ElementTarget => ({
    strategy: 'xpath',
    value: '//x',
    locator: { by: 'within', container: { role: 'row', text: 'Ada' }, inner }
  })
  const cell = inRow({ by: 'text', text: 'Pending' })
  const check = (
    pendingAssertion: 'textEquals' | 'textIncludes',
    element: ElementTarget,
    expected: string,
    text = 'Pending',
    plainElement: ElementTarget | undefined = el
  ): unknown => {
    const step = pendingAssertionStep({ pendingAssertion, element, plainElement, text }, expected)
    expect(isStep(step)).toBe(true)
    expect(step).not.toHaveProperty('plainElement')
    return 'element' in step ? step.element : undefined
  }

  it('keeps the row while the expected text agrees with the text it is found by', () => {
    expect(check('textEquals', cell, 'Pending')).toBe(cell)
    expect(check('textIncludes', cell, 'Pend')).toBe(cell)
  })

  it('finds the element without its text when another one is expected', () => {
    expect(check('textEquals', cell, 'Done')).toBe(el)
    expect(check('textEquals', cell, 'Pend')).toBe(el)
    expect(check('textIncludes', cell, 'Done')).toBe(el)
  })

  it('does the same for a role named by its content', () => {
    const button = inRow({ by: 'role', role: 'button', name: 'Follow' })
    expect(check('textEquals', button, 'Follow', 'Follow')).toBe(button)
    expect(check('textEquals', button, 'Unfollow', 'Follow')).toBe(el)
  })

  it('does the same for the row itself', () => {
    expect(check('textIncludes', inRow(null), 'Ada', 'Ada Paris')).toMatchObject(inRow(null))
    expect(check('textIncludes', inRow(null), 'Rome', 'Ada Paris')).toBe(el)
  })

  it('keeps the row when the element is not found by its text', () => {
    const byTestId = inRow({ by: 'testId', attribute: 'data-testid', value: 'state' })
    const info = { pendingAssertion: 'textEquals' as const, element: byTestId, text: 'Pending' }
    expect(pendingAssertionStep(info, 'Done')).toMatchObject({ element: byTestId })
  })
})

describe('assertionModalType', () => {
  it('maps text-taking assertions to the modal copy keys', () => {
    expect(assertionModalType('textEquals')).toBe('text')
    expect(assertionModalType('textIncludes')).toBe('text-includes')
    expect(assertionModalType('valueEquals')).toBe('value')
    expect(assertionModalType('titleEquals')).toBe('page-title')
    expect(assertionModalType('urlIncludes')).toBe('page-url')
  })
})
