import { describe, it, expect } from 'vitest'
import * as checks from '@shared/failureReason'
import type { FailedAt, FailureReason } from '@shared/failureReason'
import { fieldNote } from '@shared/fieldSecrecy'
import { foundText } from '@shared/foundText'
import { elementName } from '@shared/describeStep'
import type { InnerLocator, Step } from '@shared/types/step'
import en from '../src/renderer/src/assets/translations/en.json'

interface Raw {
  exceptionClass?: string
  message: string
}
// Messages are written as they are in the results
const found = ({ message, ...rest }: Raw): Parameters<typeof checks.failureReason>[0] => ({
  ...rest,
  message: foundText(message)
})
const failureReason = (
  failure: Raw,
  ...rest: [step: Step, element: string, steps?: Step[]]
): FailureReason => checks.failureReason(found(failure), ...rest)
const codeFailureReason = (failure: Raw, mobile: boolean): FailureReason | null =>
  checks.codeFailureReason(found(failure), mobile)
const openingReason = (failure: Raw): FailureReason => checks.openingReason(found(failure))
const shownMessage = (failure: Raw, at: FailedAt): string | null =>
  checks.shownMessage(found(failure), at)
const shownLog = (log: string, steps: Step[], hidden: string): string =>
  checks.shownLog(foundText(log), steps, hidden)

const click: Step = {
  id: 'c',
  kind: 'click',
  element: { strategy: 'css', value: '#save', label: 'Save' }
}
const bare: Step = { id: 'b', kind: 'click', element: { strategy: 'css', value: '#btn-x' } }
const assertText: Step = {
  id: 'a',
  kind: 'assert',
  check: 'textEquals',
  element: { strategy: 'css', value: '#save', label: 'Save' },
  expected: 'Welcome'
}
const nav: Step = { id: 'n', kind: 'navigate', url: 'https://shop.test' }

const save = { strategy: 'css' as const, value: '#save' }
const el = (s: Step): string => elementName('element' in s ? s.element : undefined)
const reason = (exceptionClass: string | undefined, message: string, step: Step) =>
  failureReason({ exceptionClass, message }, step, el(step))

const R = 'failedStep.reason.'

describe('failureReason', () => {
  it('maps NoSuchElementError to notFound', () => {
    expect(reason('Selenium::WebDriver::Error::NoSuchElementError', 'x', click)).toEqual({
      key: `${R}notFound`,
      params: { element: '"Save"' }
    })
  })

  it('maps "Unable to locate" to notFound without leaking the selector', () => {
    const r = reason(
      'RuntimeError',
      'Unable to locate element: {"method":"css selector","selector":"#btn-x"}',
      bare
    )
    expect(r.key).toBe(`${R}notFound`)
    expect(r.params.element).toBe('this element')
    expect(JSON.stringify(r)).not.toContain('#btn-x')
  })

  it('maps UnknownObjectException to notFound', () => {
    expect(reason('Watir::Exception::UnknownObjectException', 'x', click).key).toBe(`${R}notFound`)
  })

  describe('wait helper', () => {
    const wait = (state: string | null) =>
      reason(
        'WaitHelper::TimeoutError',
        `Waited 10s for element to be clickable${state === null ? '' : `; last seen: ${state}`}`,
        click
      ).key
    it.each([
      ['not found', 'notFound'],
      ['present but not visible', 'hidden'],
      ['visible but disabled', 'disabled'],
      ['click intercepted: <div class="modal">', 'covered'],
      ['not interactable: element has zero size', 'unusable'],
      ['something new', 'unusable']
    ])('last seen %s', (state, key) => {
      expect(wait(state)).toBe(`${R}${key}`)
    })
    it('no state is unusable', () => {
      expect(wait(null)).toBe(`${R}unusable`)
    })
    it.each([
      ['stale element', 'stale'],
      ['still moving', 'stale'],
      ['drop target not found', 'notFound'],
      ['not found after 3 scrolls', 'notFound']
    ])('last seen %s', (state, key) => {
      expect(wait(state)).toBe(`${R}${key}`)
    })
    it('stale from the wait helper opens with a capital', () => {
      expect(
        reason('WaitHelper::TimeoutError', 'Waited 1s for x; last seen: stale element', bare)
      ).toMatchObject({ key: `${R}stale`, params: { element: 'This element' } })
    })
    it('handles the gem message format, with and without the eventually prefix', () => {
      const msg = 'Waited 10s for {id: "x"} to be visible and enabled; last seen: not found'
      expect(reason('WaitHelper::TimeoutError', msg, click).key).toBe(`${R}notFound`)
      expect(
        reason('WaitHelper::TimeoutError', `(still failing after 3s)\n${msg}`, click).key
      ).toBe(`${R}notFound`)
    })
    it('recognises the message when the class is generic', () => {
      expect(reason('RuntimeError', 'Waited 2.5s for x; last seen: not found', click).key).toBe(
        `${R}notFound`
      )
    })
  })

  it('maps a plain TimeoutError on a click to timedOut, but not on an assert', () => {
    const cls = 'Selenium::WebDriver::Error::TimeoutError'
    expect(reason(cls, 'timed out', click)).toEqual({
      key: `${R}timedOut`,
      params: { element: '"Save"' }
    })
    expect(reason(cls, 'timed out', assertText)).toEqual({ key: `${R}generic`, params: {} })
  })

  it.each([
    'Selenium::WebDriver::Error::ElementNotInteractableError',
    'Selenium::WebDriver::Error::ElementClickInterceptedError',
    'Watir::Exception::ObjectDisabledException'
  ])('maps %s to notInteractable', (cls) => {
    expect(reason(cls, 'x', click).key).toBe(`${R}notInteractable`)
  })

  it('opens the stale sentence with a capital', () => {
    expect(reason('Selenium::WebDriver::Error::StaleElementReferenceError', 'x', bare)).toEqual({
      key: `${R}stale`,
      params: { element: 'This element' }
    })
  })

  describe('expectations', () => {
    const cls = 'RSpec::Expectations::ExpectationNotMetError'
    const expected = {
      key: `${R}expected`,
      params: { expected: '"Welcome"', actual: '"Hello"' },
      actualValue: 'Hello'
    }
    const msg = 'expected: "Welcome"\n     got: "Hello"\n\n(compared using ==)\n'
    it('parses expected and got', () => {
      expect(reason(cls, msg, assertText)).toEqual(expected)
    })
    it('strips the eventually prefix', () => {
      expect(reason(cls, `(still failing after 5s)\n${msg}`, assertText)).toEqual(expected)
      expect(reason(cls, `(still failing after 2.5s)\n${msg}`, assertText)).toEqual(expected)
    })
    it('parses the include form', () => {
      expect(reason(cls, 'expected "Hello world" to include "Welcome"', assertText)).toEqual({
        key: `${R}expected`,
        params: { expected: '"Welcome"', actual: '"Hello world"' },
        actualValue: 'Hello world'
      })
    })
    it('unescapes the actual value', () => {
      const r = reason(cls, 'expected: "a"\n got: "say \\"hi\\" \\\\ now"', assertText)
      expect(r.actualValue).toBe('say "hi" \\ now')
    })
    it('uses the check fallback when the expected side is not a quoted string', () => {
      expect(reason(cls, 'expected: 3\n got: 4', assertText).key).toBe(`${R}checkFailed`)
      expect(reason(cls, 'expected: truthy value\n got: false', assertText).key).toBe(
        `${R}checkFailed`
      )
    })
    it('leaves actualValue unset for other escapes', () => {
      const r = reason(cls, 'expected: "a"\n got: "line\\nbreak"', assertText)
      expect(r.params.actual).toBe('"line\\nbreak"')
      expect(r).not.toHaveProperty('actualValue')
    })
    it('truncates long printed values to 80 characters', () => {
      const long = `"${'x'.repeat(200)}"`
      const r = reason(cls, `expected: "a"\n got: ${long}`, assertText)
      expect(r.params.actual).toHaveLength(80)
      expect(r.params.actual.endsWith('…')).toBe(true)
    })
    it('does not call an assert with "Unable to locate" in its text notFound', () => {
      const r = reason(cls, 'expected: "ok"\n got: "Unable to locate your order"', assertText)
      expect(r.key).toBe(`${R}expected`)
    })
    it('falls back to checkFailed when nothing parses', () => {
      expect(reason(cls, 'expected true, got false', assertText)).toEqual({
        key: `${R}checkFailed`,
        params: { element: '"Save"' }
      })
    })
  })

  it('maps a refused connection on navigate to cantOpen', () => {
    expect(reason('Errno::ECONNREFUSED', 'Connection refused', nav)).toEqual({
      key: `${R}cantOpen`,
      params: { url: 'https://shop.test' }
    })
  })

  it('falls back to generic', () => {
    expect(reason('ArgumentError', 'wrong number of arguments', click)).toEqual({
      key: `${R}generic`,
      params: {}
    })
  })
})

describe('the messages of ruby_raider 4.3.0', () => {
  const NOT_MET = 'RSpec::Expectations::ExpectationNotMetError'
  const price = { strategy: 'mobileText', value: '$8.88', label: 'Price', os: 'ios' as const }
  const phoneCheck = (check: string): Step =>
    ({ id: 'p', kind: 'assert', check, element: price, expected: '$8.88' }) as unknown as Step
  const seen = (what: string, last: string): string =>
    `expected the block to ${what}, last seen${last} after 10.07s`

  it('says what the phone showed instead of the expected text', () => {
    const message = seen('have exact text "$8.88"', ' "$9.99"')
    expect(reason(NOT_MET, message, phoneCheck('textEquals'))).toEqual({
      key: `${R}expectedApp`,
      params: { expected: '"$8.88"', actual: '"$9.99"' },
      actualValue: '$9.99'
    })
    expect(reason(NOT_MET, message, assertText).key).toBe(`${R}expected`)
  })

  describe('about a field that could be a password', () => {
    const field = { strategy: 'css' as const, value: '#password', label: 'Password' }
    const check: Step = {
      id: 'v',
      kind: 'assert',
      check: 'valueEquals',
      element: field,
      expected: 'x'
    }
    const plain: Step = { ...check, plainField: fieldNote(field) }
    const typed: Step = { id: 't', kind: 'type', element: field, text: '', secret: true }
    const found = seen('have value "x"', ' "hunter2"')
    const old = 'expected: "x"\n     got: "hunter2"\n'
    const why = (message: string, step: Step, steps: Step[] = [step]): FailureReason =>
      failureReason({ exceptionClass: NOT_MET, message }, step, 'Password', steps)
    const hidden = { key: `${R}valueHidden`, params: { expected: '"x"' } }

    it.each([found, old])('says what it held only when it is no password: %s', (message) => {
      expect(why(message, check)).toEqual(hidden)
      expect(why(message, plain).actualValue).toBe('hunter2')
      // The test types a password there, whatever the check says
      expect(why(message, plain, [typed, plain])).toEqual(hidden)
      const element = { ...field, value: 'input[type="password"]' }
      expect(why(message, { ...plain, element, plainField: fieldNote(element) } as Step)).toEqual(
        hidden
      )
    })

    it('knows the field by its locator too, and hides a text check of it', () => {
      const locator = { by: 'label', text: 'Password' } as const
      const text: Step = {
        id: 'x',
        kind: 'assert',
        check: 'textEquals',
        element: { strategy: 'xpath', value: '//b', locator },
        expected: 'x'
      }
      const secret: Step = { ...typed, element: { ...field, locator } }
      expect(why(seen('have text "x"', ' "hunter2"'), text, [secret, text])).toEqual(hidden)
      expect(why(seen('have text "x"', ' "hunter2"'), text).actualValue).toBe('hunter2')
    })

    it('believes the note only for the way the field was found then', () => {
      const locator = { by: 'label', text: 'Name' } as const
      const element = { ...field, locator: { ...locator } }
      const step = { ...check, element, plainField: fieldNote(element) } as Step
      // As it comes back from the file
      expect(why(found, JSON.parse(JSON.stringify(step)) as Step).actualValue).toBe('hunter2')
      for (const other of [
        { ...element, value: '#other' },
        { ...element, locator: { ...locator, text: 'Password' } },
        field
      ]) {
        expect(why(found, { ...step, element: other } as Step)).toEqual(hidden)
      }
      expect(why(found, { ...step, plainField: true } as unknown as Step)).toEqual(hidden)
    })

    it('says nothing of the value in a test written in code', () => {
      const code = (message: string): FailureReason | null =>
        codeFailureReason({ exceptionClass: NOT_MET, message }, false)
      expect(code(found)).toEqual({ key: `${R}codeValue`, params: { expected: '"x"' } })
      expect(code(old)).toBeNull()
      expect(code('expected "hunter2" to include "x"')).toBeNull()
    })

    it('tells which raw messages could hold it', () => {
      const may = (message: string, step: Step | null, steps: Step[], cls = NOT_MET): boolean =>
        shownMessage({ exceptionClass: cls, message }, { step, steps }) === null
      for (const message of [found, old]) {
        expect(may(message, check, [typed, check])).toBe(true)
        expect(may(message, null, [typed, check])).toBe(true)
        // Never on show when the reason says that Raider keeps it back
        expect(may(message, check, [check])).toBe(true)
        // The check may be gone, or about another field now
        expect(may(message, null, [typed])).toBe(true)
        expect(may(message, plain, [plain])).toBe(false)
      }
      expect(may(found, null, [plain])).toBe(true)
      expect(may(old, null, [plain])).toBe(false)
      expect(may(seen('have value "x"', ' ""'), check, [check])).toBe(false)
      expect(may(seen('have value "x"', ': not found'), check, [typed, check])).toBe(false)
      expect(may(seen('have text "a"', ' "b"'), null, [typed, check])).toBe(false)
      expect(may('sent hunter2', typed, [typed], 'RuntimeError')).toBe(true)
      expect(may('x', typed, [typed], 'Raider::NotActionable')).toBe(false)
      // What the test's own code checks isn't known
      const custom: Step = { id: 'k', kind: 'custom', code: 'expect(it).to eq "x"' }
      expect(may(old, custom, [typed, custom])).toBe(true)
      expect(may(found, custom, [custom])).toBe(true)
      expect(may(old, custom, [custom])).toBe(false)
    })
  })

  it.each(['exact text', 'text', 'value', 'title', 'url'])(
    'gives no reason when the %s should have been another',
    (what) => {
      const step: Step = { ...assertText, plainField: fieldNote(save) } as Step
      for (const last of [' "Error"', ' ""', ': not found']) {
        const message = `expected the block not to have ${what} "Error", last seen${last} after 10.0s`
        expect(reason(NOT_MET, message, step)).toEqual({
          key: `${R}checkFailed`,
          params: { element: '"Save"' }
        })
        expect(codeFailureReason({ exceptionClass: NOT_MET, message }, true)).toBeNull()
      }
    }
  )

  it.each([
    ['have text "a"', ' "b \\"c\\", last seen \\"d\\""', 'b "c", last seen "d"'],
    ['have value "a"', ' "b"', 'b'],
    ['have title "a"', ' "b"', 'b']
  ])('reads the value of %s', (what, last, actualValue) => {
    const step = { ...assertText, plainField: fieldNote(save) } as Step
    expect(reason(NOT_MET, seen(what, last), step).actualValue).toBe(actualValue)
  })

  it.each([' ""', ' nil'])('says there was no text for%s', (last) => {
    expect(reason(NOT_MET, seen('have text "a"', last), phoneCheck('textIncludes'))).toEqual({
      key: `${R}expectedNothing`,
      params: { expected: '"a"' }
    })
  })

  it.each([
    ['have exact text "$15.99"', ': not found', 'notFound'],
    ['be visible', ': not found', 'notFound'],
    ['be visible', ' hidden', 'hidden'],
    ['be enabled', ' disabled', 'disabled'],
    ['be hidden', ' visible', 'stillVisible'],
    ['be checked', ' unchecked', 'notChecked']
  ])('expected to %s, last seen%s', (what, last, key) => {
    expect(reason(NOT_MET, seen(what, last), phoneCheck('displayed')).key).toBe(`${R}${key}`)
    const wait = { id: 'w', kind: 'wait', element: price, until: 'visible' } as unknown as Step
    expect(reason(NOT_MET, seen(what, last), wait).key).toBe(`${R}${key}`)
  })

  it('is not fooled by a text that says "not found"', () => {
    const message = seen('have text "a"', ' ", last seen: not found after 1s"')
    expect(reason(NOT_MET, message, assertText).key).toBe(`${R}expected`)
    const stale = seen('have text "a, but the element is stale"', ' "b"')
    expect(reason(NOT_MET, stale, assertText).key).toBe(`${R}expected`)
  })

  it('knows a stale element, and an address after the time it waited', () => {
    const stale = 'expected <a> to have text "a", but the element is stale; use the block form'
    expect(reason(NOT_MET, stale, assertText).key).toBe(`${R}stale`)
    const url = '(waited 10.02s) expected "https://a.test/x" to include "/cart"'
    expect(reason(NOT_MET, url, assertText).params.expected).toBe('"/cart"')
  })

  it.each([
    ['be visible', 'hidden'],
    ['be enabled', 'disabled'],
    ['be stable', 'stale'],
    ['receive events; `<div>` covers it at (1, 2)', 'covered'],
    ['be editable', 'unusable']
  ])('an element that had to %s', (check, key) => {
    const message = `waited 10s for \`<button>Save</button>\` to ${check}`
    expect(reason('Raider::NotActionable', message, click).key).toBe(`${R}${key}`)
  })

  it('names the password variable that is missing', () => {
    expect(reason('KeyError', 'key not found: "RAIDER_SECRET_1"', click)).toEqual({
      key: `${R}secretMissing`,
      params: { name: 'RAIDER_SECRET_1' }
    })
    expect(reason('KeyError', 'key not found: "HOME_PAGE"', click).key).toBe(`${R}generic`)
  })

  it.each([
    ['Net::ReadTimeout', 'Net::ReadTimeout with #<TCPSocket:(closed)>', 'openTimeout'],
    ['Errno::ECONNREFUSED', 'Failed to open TCP connection', 'openUnreachable'],
    ['Errno::ECONNRESET', 'Connection reset by peer', 'openNoAnswer'],
    ['EOFError', 'end of file reached', 'openNoAnswer'],
    [
      'Selenium::WebDriver::Error::SessionNotCreatedError',
      'timed out after 60000ms',
      'openTimeout'
    ],
    ['Selenium::WebDriver::Error::UnknownError', 'It broke', 'didNotOpen'],
    [undefined, 'It broke', 'didNotOpen']
  ])('an app that did not open: %s', (exceptionClass, message, key) => {
    expect(openingReason({ exceptionClass, message })).toEqual({ key: `${R}${key}`, params: {} })
  })

  describe('of a test the user wrote in code', () => {
    const code = (exceptionClass: string, message: string, mobile = true): FailureReason | null =>
      codeFailureReason({ exceptionClass, message }, mobile)
    it('says what the message says', () => {
      expect(code(NOT_MET, seen('have text "Add to Cart"', ': not found'))?.key).toBe(
        `${R}codeNotFound`
      )
      expect(code('Selenium::WebDriver::Error::NoSuchElementError', 'x')?.key).toBe(
        `${R}codeNotFound`
      )
      const other = seen('have text "a"', ' "b"')
      expect(code(NOT_MET, other)?.key).toBe(`${R}expectedApp`)
      expect(code(NOT_MET, other, false)?.key).toBe(`${R}expected`)
      expect(code('Net::ReadTimeout', 'x')?.key).toBe(`${R}phoneTimeout`)
      expect(code('Selenium::WebDriver::Error::SessionNotCreatedError', 'x')?.key).toBe(
        `${R}didNotOpen`
      )
      expect(code('KeyError', 'key not found: "RAIDER_SECRET_2"')?.key).toBe(`${R}secretMissing`)
    })
    it('says nothing when it does not know', () => {
      expect(code('NoMethodError', 'undefined method x')).toBeNull()
      expect(code(NOT_MET, 'expected true')).toBeNull()
      expect(code('Net::ReadTimeout', 'x', false)).toBeNull()
    })
  })
})

describe('en.json failedStep.reason', () => {
  it('has every reason key', () => {
    const reasons = (en as unknown as { failedStep: { reason: Record<string, string> } }).failedStep
      .reason
    for (const k of [
      'notFound',
      'hidden',
      'disabled',
      'covered',
      'unusable',
      'timedOut',
      'notInteractable',
      'stale',
      'expected',
      'checkFailed',
      'cantOpen',
      'generic',
      'expectedApp',
      'expectedNothing',
      'stillVisible',
      'notChecked',
      'secretMissing',
      'openTimeout',
      'openNoAnswer',
      'openUnreachable',
      'valueHidden',
      'codeValue',
      'didNotOpen',
      'codeNotFound',
      'phoneTimeout'
    ]) {
      expect(reasons[k], k).toBeTruthy()
    }
  })
})

describe('an element found by its row', () => {
  const inRow = (inner: InnerLocator | null, label?: string): Step => ({
    id: 'r',
    kind: 'click',
    element: {
      strategy: 'xpath',
      value: '//x',
      ...(label ? { label } : {}),
      locator: { by: 'within', container: { role: 'row', text: 'Ada' }, inner }
    }
  })
  const missing = 'Selenium::WebDriver::Error::NoSuchElementError'

  it('is named with its row', () => {
    const step = inRow({ by: 'role', role: 'button', name: 'Remove' }, 'Remove')
    expect(reason(missing, 'x', step)).toEqual({
      key: `${R}notFound`,
      params: { element: '"Remove" in the row with "Ada"' }
    })
  })

  it('starts the sentence with a capital', () => {
    expect(
      reason('Selenium::WebDriver::Error::StaleElementReferenceError', 'x', inRow(null))
    ).toEqual({ key: `${R}stale`, params: { element: 'The row with "Ada"' } })
  })
})

describe('shownLog', () => {
  const typed: Step = {
    id: 't',
    kind: 'type',
    element: { strategy: 'css', value: '#password' },
    text: '',
    secret: true
  }
  const log = [
    'Failures:',
    '  expected the block to have value "x", last seen "hun\\"ter2" after 1.0s',
    '  expected the block to have text "x", last seen "Hello" after 1.0s',
    '  expected: "x"',
    '       got: "hunter2"',
    '  expected "hunter2" to include "x"'
  ].join('\n')

  it('has no value of a field, and keeps the rest', () => {
    const shown = shownLog(log, [], '(hidden)')
    expect(shown).toBe(log.replace('"hun\\"ter2"', '(hidden)'))
  })

  it('has no other value either when a test types a password', () => {
    const shown = shownLog(log, [typed], '(hidden)')
    expect(shown).not.toContain('hun')
    expect(shown).toContain('"Hello"')
    expect(shown).toContain('got: (hidden)')
    expect(shown).toContain('expected (hidden) to include "x"')
  })

  // A pattern, any value, and the attribute, as ruby_raider 4.3.0 prints them
  it.each([
    'the block to have value /x+/i',
    'the block to have value "a, last seen \\"b\\" after 1s"',
    'the block not to have value "x"',
    'the block to have value 5',
    '<input id="pw"> to have attribute "value" "x"',
    'the block to have attribute "value" /x+/',
    'the block to have attribute "value"',
    'the block to have attribute :value "x"'
  ])('has not what was seen by: expected %s', (check) => {
    const line = (seen: string): string => `1) expected ${check}, last seen ${seen} after 5.0s`
    for (const value of ['"hunter2"', '"hunter2 after 3s, last seen \\"it\\""', '"hunter2']) {
      const shown = shownLog(line(value) + '\nrspec ./a', [], '(hidden)')
      expect(shown).not.toContain('hunter2')
      expect(shown).toMatch(/after 5\.0s\nrspec \.\/a$/)
      const at: FailedAt = { step: null, steps: [] }
      const failure = { exceptionClass: 'RSpec::Expectations::ExpectationNotMetError' }
      expect(shownMessage({ ...failure, message: line(value) }, at)).toBeNull()
    }
    if (!check.includes('last seen')) expect(shownLog(line('nil'), [], 'x')).toBe(line('nil'))
  })

  it.each(['the block to have attribute "class" "x"', 'the block to have text /x+/'])(
    'has what was seen by: expected %s',
    (check) => {
      const line = `expected ${check}, last seen "Hello" after 5.0s`
      expect(shownLog(line, [typed], '(hidden)')).toBe(line)
    }
  )

  describe('in the pieces of a run', () => {
    const run = (...output: [chunk: string, worker?: number][]): string[] =>
      checks.shownOutput(
        output.map(([chunk, worker]) => ({ stream: 'stdout', chunk: foundText(chunk), worker })),
        [typed],
        '(hidden)'
      )

    it('hides a value that is in several, with another worker in between', () => {
      const pieces = run(
        ['expected: "x"\n     got: "hun', 1],
        ['expected the block to have value "x", last ', 2],
        ['ter2"\nnext', 1],
        ['seen "hunter2" after 1.0s', 2]
      )
      expect(pieces).toEqual([
        'expected: "x"\n     got: (hidden)',
        'expected the block to have value "x", last ',
        '\nnext',
        'seen (hidden) after 1.0s'
      ])
    })

    it('hides it in colour, which is left out', () => {
      const red = '\u001b[31m'
      expect(
        run(
          [`  ${red}expected: "x"\u001b[0m\n  ${red}     got: "hunter2"\u001b[0m\n\u001b`],
          ['[1mok']
        )
      ).toEqual(['  expected: "x"\n       got: (hidden)\n', 'ok'])
    })

    it('leaves everything else as it was', () => {
      const texts = ['', 'a', '\n', 'got it: "b"\r\n', '']
      expect(run(...texts.map((text): [string] => [text]))).toEqual(texts)
      expect(run()).toEqual([])
    })
  })

  it('takes no longer for output made to be slow', () => {
    const started = Date.now()
    shownLog('to have value "x", last seen '.repeat(50_000), [typed], 'x')
    shownLog('to have value, last seen after 1s\n'.repeat(50_000), [typed], 'x')
    shownLog(', last seen "a" after 1'.repeat(50_000), [typed], 'x')
    shownLog('\u001b['.repeat(100_000), [typed], 'x')
    shownLog('to have value "'.repeat(50_000), [typed], 'x')
    shownLog(' '.repeat(100_000), [typed], 'x')
    shownLog('\n'.repeat(200_000), [typed], 'x')
    shownLog('expected "'.repeat(50_000), [typed], 'x')
    expect(Date.now() - started).toBeLessThan(1500)
  })
})
