// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { findRuby } from './rubyBin'
import { renderStep } from '../../../src/main/codegen/steps'
import { generateProjectSpecFile } from '../../../src/main/codegen/testFile'
import { mobileQuery, scrollQuery } from '../../../src/shared/mobileLocators'
import { describeStepEnglish } from '../../../src/shared/describeStepEnglish'
import {
  isStep,
  stepsFitProject,
  stepsFitTogether,
  testOs,
  type ElementTarget,
  type Locator,
  type Step
} from '../../../src/shared/types/step'
import type { MobileOs } from '../../../src/shared/types/mobile'

const on = (os: MobileOs, locator: Locator): ElementTarget => ({
  strategy: 'xpath',
  value: '//x',
  os,
  locator
})
const byId = (os: MobileOs, value = 'login-button'): ElementTarget =>
  on(os, { by: 'accessibilityId', value })
const ruby = (step: object): string =>
  renderStep({ id: 's', ...step } as Step, { receiver: 'helper' })

describe('Ruby for a phone', () => {
  it.each([
    [
      { kind: 'click', element: byId('ios') },
      "driver.find_element(accessibility_id: 'login-button').click"
    ],
    [
      { kind: 'click', element: on('android', { by: 'resourceId', value: 'login' }) },
      `driver.find_element(uiautomator: 'new UiSelector().resourceId("login")').click`
    ],
    [
      { kind: 'click', element: on('android', { by: 'resourceId', value: 'android:id/button1' }) },
      "driver.find_element(id: 'android:id/button1').click"
    ],
    [
      { kind: 'click', element: on('ios', { by: 'mobileText', text: 'Buy' }) },
      `driver.find_element(predicate: 'label == "Buy"').click`
    ],
    [{ kind: 'swipe', os: 'ios', direction: 'up' }, "swipe('up')"],
    [
      { kind: 'swipe', os: 'android', direction: 'down', element: byId('android', 'list') },
      "swipe('down', driver.find_element(accessibility_id: 'list'))"
    ],
    [
      { kind: 'scrollTo', element: byId('ios') },
      "driver.execute_script('mobile: scrollToElement', { elementId: driver.find_element(accessibility_id: 'login-button').id })"
    ],
    [
      { kind: 'scrollTo', element: byId('android') },
      "driver.execute_script('mobile: scroll', { strategy: 'accessibility id', selector: 'login-button' })"
    ],
    [{ kind: 'back' }, 'driver.back'],
    [
      { kind: 'type', element: byId('ios'), text: '' },
      "driver.find_element(accessibility_id: 'login-button').clear"
    ]
  ])('%j', (step, expected) => {
    expect(ruby(step)).toBe(expected)
  })

  it("checks a field's content by its text on Android, which has no value", () => {
    const check = { kind: 'assert', check: 'valueEquals', expected: 'bob' }
    expect(ruby({ ...check, element: byId('android') })).toContain("have_text('bob', exact: true)")
    expect(ruby({ ...check, element: byId('ios') })).toContain("have_value('bob')")
  })

  it('says each step in plain words', () => {
    const say = (step: object): string => describeStepEnglish({ id: 's', ...step } as Step)
    expect(say({ kind: 'openApp', os: 'ios' })).toBe('Open the app')
    expect(say({ kind: 'click', element: byId('ios') })).toBe('Tap "login-button"')
    expect(say({ kind: 'swipe', os: 'ios', direction: 'left' })).toBe('Swipe left')
    expect(say({ kind: 'scrollTo', element: byId('ios') })).toBe('Scroll to "login-button"')
  })
})

const NASTY = [
  `it's "quoted"`,
  'back\\slash \\" both',
  'two\nlines\tand tab',
  'emoji 🛒 #{1 + 1} %w[x] `id`',
  `") or true or ("`,
  `'] | //*['`
]

describe('text from the app stays text', () => {
  it.each(NASTY)('%j', (text) => {
    for (const os of ['ios', 'android'] as const) {
      const locators: Locator[] = [
        { by: 'accessibilityId', value: text },
        { by: 'mobileText', text },
        ...(os === 'android' ? [{ by: 'resourceId', value: text } as const] : [])
      ]
      for (const locator of locators) {
        const target = on(os, locator)
        const { using, value } = mobileQuery(target)!
        const inside = value.match(
          /^(?:new UiSelector\(\)\.\w+\(|label == )("(?:\\.|[^"\\])*")\)?$/s
        )?.[1]
        if (using === 'accessibility id') expect(value).toBe(text)
        else if (inside) expect(inside.slice(1, -1).replace(/\\(.)/gs, '$1')).toBe(text)
        else {
          // The only thing between the brackets is one XPath literal, or a concat of some
          expect(using).toBe('xpath')
          expect(value).toMatch(
            /^\/\/\*\[@[\w-]+=(?:'[^']*'|"[^"]*"|concat\((?:'[^']*'|"[^"]*")(?:,\s*(?:'[^']*'|"[^"]*"))+\))\]$/s
          )
        }
      }
    }
  })

  const rubyBin = findRuby()
  it.skipIf(!rubyBin)('and Ruby reads the same query back', () => {
    for (const text of NASTY) {
      const target = on('android', { by: 'mobileText', text })
      const line = renderStep({ id: 's', kind: 'click', element: target }, { receiver: 'helper' })
      const code = `# encoding: utf-8
require 'json'
d = Object.new
def d.find_element(q); puts JSON.generate(q); self; end
def d.click; end
define_singleton_method(:driver) { d }
${line}`
      const { stdout, stderr } = spawnSync(rubyBin!, ['-Ku', '-Eutf-8'], {
        encoding: 'utf-8',
        input: code
      })
      expect(stderr).toBe('')
      expect(Object.values(JSON.parse(stdout))).toEqual([mobileQuery(target)!.value])
    }
  })
})

describe('steps of one test', () => {
  const tap = (os: MobileOs): Step => ({ id: 't', kind: 'click', element: byId(os) })
  const web: Step = { id: 'w', kind: 'click', element: { strategy: 'css', value: 'a' } }
  const custom: Step = { id: 'c', kind: 'custom', code: 'puts 1' }

  it('are for one phone, or for a website', () => {
    expect(stepsFitTogether([tap('ios'), custom])).toBe(true)
    expect(stepsFitTogether([tap('ios'), tap('android')])).toBe(false)
    expect(stepsFitTogether([tap('ios'), web])).toBe(false)
    expect(testOs([custom, tap('android')])).toBe('android')
    expect(stepsFitProject([tap('ios')], 'selenium')).toBe(false)
    expect(stepsFitProject([web], 'appium')).toBe(false)
    expect(stepsFitProject([custom], 'appium')).toBe(true)
  })

  it('are refused when something in them is off', () => {
    expect(isStep(tap('ios'))).toBe(true)
    expect(isStep({ ...tap('ios'), element: { ...byId('ios'), os: 'windows' } })).toBe(false)
    expect(isStep({ id: 'x', kind: 'swipe', os: 'ios', direction: 'around' })).toBe(false)
    const css: Locator = { by: 'css', value: 'a' }
    expect(isStep({ id: 'x', kind: 'click', element: on('ios', css) })).toBe(false)
  })

  it('scrolls on Android only to what its scroll command can look for', () => {
    expect(scrollQuery(on('android', { by: 'xpath', value: '//a' }))).toBeNull()
  })
})

it('writes a spec that names the app instead of an address', () => {
  const steps: Step[] = [
    { id: '1', kind: 'openApp', os: 'ios' },
    { id: '2', kind: 'click', element: byId('ios') }
  ]
  const content = generateProjectSpecFile(
    { name: 'log in', steps },
    { fileRelPath: 'spec/log_in_spec.rb', helperPath: 'helpers' }
  )
  expect(content).toContain('    # The app opens fresh for each test\n')
  expect(content).toContain("accessibility_id: 'login-button'")
})
