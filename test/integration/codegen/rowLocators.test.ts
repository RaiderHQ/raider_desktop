// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { renderStep } from '../../../src/main/codegen/steps'
import { migrateLegacyStep } from '../../../src/main/codegen/legacy'
import { withinXPath } from '../../../src/shared/locatorSelectors'
import { isStep } from '../../../src/shared/types/step'
import type {
  ElementTarget,
  InnerLocator,
  RowContainer,
  Step
} from '../../../src/shared/types/step'

const target = (
  text: string,
  inner: InnerLocator | null,
  role: RowContainer['role'] = 'row'
): ElementTarget => ({
  strategy: 'xpath',
  value: withinXPath({ role, text }, inner)!,
  locator: { by: 'within', container: { role, text }, inner }
})
const remove: InnerLocator = { by: 'role', role: 'button', name: 'Remove' }
const click = (element: ElementTarget): Step => ({ id: 'x', kind: 'click', element })
const helper = { receiver: 'helper' } as const

describe('rendering a row step', () => {
  it.each([
    [
      target('Ada', remove),
      "driver.find_element(by_role('row', has_text: 'Ada')).find_element(by_role('button', name: 'Remove', exact: true)).click"
    ],
    [
      target('Ada', { by: 'role', role: 'checkbox' }),
      "driver.find_element(by_role('row', has_text: 'Ada')).find_element(by_role('checkbox')).click"
    ],
    [
      target('Milk', null, 'listitem'),
      "driver.find_element(by_role('listitem', has_text: 'Milk')).click"
    ],
    [
      target("O'Neil #{x}", { by: 'text', text: 'Active' }),
      "driver.find_element(by_role('row', has_text: 'O\\'Neil #{x}')).find_element(text: ['Active', { exact: true }]).click"
    ]
  ])('%#', (element, expected) => {
    expect(renderStep(click(element), helper)).toBe(expected)
  })

  it('writes a test id by the project attribute, or as CSS', () => {
    const element = target('Ada', { by: 'testId', attribute: 'data-cy', value: 'rm' })
    const row = "@driver.find_element(by_role('row', has_text: 'Ada'))"
    expect(renderStep(click(element))).toBe(`${row}.find_element(css: '[data-cy="rm"]').click`)
    expect(renderStep(click(element), { testIdAttribute: 'data-cy' })).toBe(
      `${row}.find_element(test_id: 'rm').click`
    )
  })
})

describe('a row step out to Ruby and back', () => {
  const elements = [
    target('Ada', remove),
    target('Ada', { by: 'role', role: 'spinbutton' }),
    target('Milk', null, 'listitem'),
    target('it\'s "both" \\ a)b.click', { by: 'text', text: "it's )).click" }),
    target('Ada', { by: 'testId', attribute: 'data-testid', value: 'rm' }),
    target('Ada', { by: 'testId', attribute: 'data-cy', value: '1 "a"\\b é' })
  ]
  const kinds = (element: ElementTarget): Step[] => [
    click(element),
    { id: 'x', kind: 'type', element, text: "a'b" },
    { id: 'x', kind: 'pressKey', element, key: 'Enter' },
    { id: 'x', kind: 'switchFrame', element },
    { id: 'x', kind: 'assert', check: 'displayed', element },
    { id: 'x', kind: 'assert', check: 'notDisplayed', element },
    { id: 'x', kind: 'assert', check: 'enabled', element },
    { id: 'x', kind: 'assert', check: 'checked', element },
    { id: 'x', kind: 'assert', check: 'textEquals', element, expected: 'Hi' },
    { id: 'x', kind: 'assert', check: 'textIncludes', element, expected: 'Hi' },
    { id: 'x', kind: 'assert', check: 'valueEquals', element, expected: 'Hi' }
  ]
  it.each(elements.flatMap(kinds).map((step): [string, Step] => [JSON.stringify(step), step]))(
    '%s',
    (_name, step) => {
      const back = migrateLegacyStep(renderStep(step, helper))
      expect(isStep(back)).toBe(true)
      expect({ ...back, id: 'x' }).toEqual(step)
    }
  )

  it.each([
    "by_role('article', has_text: 'Ada')",
    "by_role('row', has_text: '')",
    "by_role('row', has_text: 'Ada', nth: 1)",
    "by_role('row', has_text: 'Ada')).find_element(css: '.x'",
    "by_role('row', has_text: 'Ada')).find_element(by_role('tab')",
    "by_role('row', has_text: 'Ada')).find_element(text: 'Active'",
    "by_role('row', has_text: 'Ada')).find_element(id: 'a')).find_element(id: 'b'"
  ])('keeps %s as code', (arg) => {
    const code = `driver.find_element(${arg}).click`
    expect(migrateLegacyStep(code)).toMatchObject({ kind: 'custom', code })
  })

  it('stays quick on a hostile line', () => {
    const started = Date.now()
    migrateLegacyStep(`driver.find_element(by_role('row', has_text: '${"\\'".repeat(3000)}`)
    migrateLegacyStep(`driver.find_element(by_role('row',${' '.repeat(20_000)}x)).click`)
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('a hand-written row line with double quotes', () => {
  it.each([
    'driver.find_element(by_role(\'row\', has_text: "#{user.name}")).click',
    'driver.find_element(by_role("row", has_text: \'Ada\')).click',
    "driver.find_element(by_role('row', has_text: 'Ada')).find_element(by_role(\"button\")).click",
    "driver.find_element(by_role('row', has_text: 'Ada')).find_element(text: [\"x\", { exact: true }]).click"
  ])('%s stays as it is', (code) => {
    expect(migrateLegacyStep(code)).toMatchObject({ kind: 'custom', code })
  })

  it('is told from a double quote in the text', () => {
    const line = `driver.find_element(by_role('row', has_text: '5" pipe')).click`
    expect(migrateLegacyStep(line)).toMatchObject({ kind: 'click' })
  })
})
