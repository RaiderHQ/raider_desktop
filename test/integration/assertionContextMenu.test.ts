import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'

const mockSend = vi.fn()
let template: MenuItemConstructorOptions[] = []

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (items: MenuItemConstructorOptions[]) => {
      template = items
      return { popup: vi.fn() }
    }
  }
}))

vi.mock('../../src/main/handlers/appState', () => ({
  appState: {
    mainWindow: { webContents: { send: (...args: unknown[]) => mockSend(...args) } }
  }
}))

import type { ElementTarget, Step } from '../../src/shared/types/step'
import { forgetPageSecrets, pageSecrets } from '../../src/main/handlers/recording/pageSecrets'
import { foundText } from '../../src/shared/foundText'
import { englishText } from '../../src/shared/describeStepEnglish'
import { showAssertionContextMenu } from '../../src/main/handlers/recording/assertionContextMenu'

const t = (key: string): string => englishText(`assertions.menu.${key}`)

const ROLE_LOCATOR = {
  by: 'role',
  role: 'button',
  name: 'Save',
  nameFrom: 'content',
  tag: 'button'
}

/** Right-clicks an element with `locator`, then picks the menu item called `label`. */
function choose(label: string, locator: unknown): unknown {
  showAssertionContextMenu(null, {
    selector: '//button[normalize-space()="Save"]',
    strategy: 'xpath',
    locator,
    elementText: foundText('Save'),
    labelText: 'Save'
  })
  const item = template.find((i) => i.label === label)!
  item.click!({} as never, undefined, {} as never)
  const sent = mockSend.mock.calls.filter((c) => c[0] === 'add-assertion-step')
  return sent[sent.length - 1][1]
}

describe('showAssertionContextMenu', () => {
  beforeEach(() => {
    mockSend.mockClear()
    template = []
  })

  it('offers no check of what is in a password field', () => {
    const labels = (inputType: string, secret?: boolean): unknown[] => {
      showAssertionContextMenu(null, { selector: '#p', strategy: 'css', inputType, secret })
      return template.map((i) => i.label)
    }
    const content = ['textIs', 'textContains', 'valueIs'].map(t)
    // A shown password is a text field that says it is one
    for (const shown of [labels('text', true), labels('password')]) {
      content.forEach((label) => expect(shown).not.toContain(label))
      expect(shown).toContain(t('visible'))
      expect(shown).toContain(t('urlContains'))
      expect(shown.filter((label) => label === t('couldBePassword'))).toHaveLength(1)
      expect(template.find((i) => i.label === t('couldBePassword'))!.enabled).toBe(false)
    }
    content.forEach((label) => expect(labels('text', false)).toContain(label))
    expect(labels('text', false)).not.toContain(t('couldBePassword'))
  })

  describe('for a field that shows its password', () => {
    const labels = (request: object): unknown[] => {
      showAssertionContextMenu(null, {
        ...{ selector: '#p', strategy: 'css', inputType: 'text', secret: false },
        ...request
      })
      return template.map((i) => i.label)
    }
    const element: ElementTarget = { strategy: 'css', value: '#p' }
    const typed: Step = { id: 't', kind: 'type', element, text: '', secret: true }

    beforeEach(() => {
      forgetPageSecrets()
      vi.stubEnv('RAIDER_SECRET_1', 'hunter2')
    })
    afterEach(() => {
      forgetPageSecrets()
      vi.unstubAllEnvs()
    })

    it('offers no check of what is in it, when the test typed a password there', () => {
      expect(labels({})).toContain(t('valueIs'))
      pageSecrets().addSteps([typed], process.env)
      expect(labels({})).not.toContain(t('valueIs'))
      expect(labels({})).toContain(t('visible'))
      forgetPageSecrets()
      expect(labels({})).toContain(t('valueIs'))
    })

    it('knows it by what is in it when it is found another way', () => {
      pageSecrets().addSteps([typed], process.env)
      const other = { selector: '#shown' }
      expect(labels({ ...other, elementValue: foundText('hunter2') })).not.toContain(t('valueIs'))
      expect(labels({ ...other, elementText: foundText(' hunter2 ') })).not.toContain(t('textIs'))
      expect(labels({ ...other, elementValue: foundText('ann') })).toContain(t('valueIs'))
    })

    it('looks for it in longer texts, unless it could be part of any word', () => {
      vi.stubEnv('RAIDER_SECRET_1', 'correct horse')
      pageSecrets().addSteps([typed], process.env)
      const text = { selector: '#note', elementText: foundText('Yours is correct horse.') }
      expect(labels(text)).not.toContain(t('textIs'))
      forgetPageSecrets()
      vi.stubEnv('RAIDER_SECRET_1', 'test')
      pageSecrets().addSteps([typed], process.env)
      expect(labels({ ...text, elementText: foundText('My latest order') })).toContain(t('textIs'))
    })

    it('says once that the title and the address are left out', () => {
      pageSecrets().addSteps([typed], process.env)
      const [pageTitle, pageUrl] = ['hunter2', 'hunter2']
      const shown = labels({ selector: '#a', pageTitle, pageUrl })
      expect(shown).toContain(t('textIs'))
      expect(shown).not.toContain(t('titleIs'))
      expect(shown.filter((label) => label === t('couldBePassword'))).toHaveLength(1)
    })

    it('goes on offering a word that the test also types for all to see', () => {
      const plain: Step = { id: 'u', kind: 'type', element, text: 'hunter2' }
      pageSecrets().addSteps([plain, typed], process.env)
      const user = { selector: '#user', elementValue: foundText('hunter2') }
      expect(labels(user)).toContain(t('valueIs'))
    })
  })

  it('notes that the field is no password when the page says so', () => {
    const value = (secret?: boolean): unknown => {
      showAssertionContextMenu(null, { selector: '#p', strategy: 'css', secret })
      template.find((i) => i.label === t('valueIs'))!.click!({} as never, undefined, {} as never)
      return mockSend.mock.calls.at(-1)![1]
    }
    expect(value(false)).toHaveProperty('plainField', true)
    expect(value()).not.toHaveProperty('plainField')
  })

  it('carries the pick without rows for a text check only', () => {
    const plain = { selector: 'td', strategy: 'css', locator: undefined }
    showAssertionContextMenu(null, {
      selector: '//td',
      strategy: 'xpath',
      plain,
      elementText: foundText('Pending'),
      labelText: 'Pending'
    })
    const send = (label: string): unknown => {
      template.find((i) => i.label === label)!.click!({} as never, undefined, {} as never)
      return mockSend.mock.calls.pop()![1]
    }
    const plainElement = { strategy: 'css', value: 'td', label: 'Pending' }
    expect(send(t('textIs'))).toMatchObject({ plainElement })
    expect(send(t('visible'))).not.toHaveProperty('plainElement')
  })

  it("keeps a well-formed locator on the assertion step's element", () => {
    expect(choose(t('visible'), ROLE_LOCATOR)).toMatchObject({
      kind: 'assert',
      check: 'displayed',
      element: {
        strategy: 'xpath',
        value: '//button[normalize-space()="Save"]',
        locator: ROLE_LOCATOR
      }
    })
  })

  it('an exact-text check is pre-filled with all 300 characters of the text', () => {
    const long = 'z'.repeat(300)
    showAssertionContextMenu(null, {
      selector: '#a',
      strategy: 'css',
      elementText: foundText(long)
    })
    template.find((i) => i.label === t('textIs'))!.click!({} as never, undefined, {} as never)
    const sent = mockSend.mock.calls.filter((c) => c[0] === 'add-assertion-step').at(-1)![1]
    expect(sent).toMatchObject({ pendingAssertion: 'textEquals', text: long })
  })

  it('keeps the locator on an assertion that asks for the expected text', () => {
    expect(choose(t('textIs'), ROLE_LOCATOR)).toMatchObject({
      pendingAssertion: 'textEquals',
      element: { locator: ROLE_LOCATOR },
      text: 'Save'
    })
  })

  it.each([
    ['an unknown kind', { by: 'magic', value: 'x' }],
    ['a missing name', { by: 'role', role: 'button' }],
    ['a non-object', 'role=button']
  ])('drops a locator with %s but keeps the element', (_label, locator) => {
    const step = choose(t('visible'), locator) as { element: object }
    expect(step.element).toEqual({
      strategy: 'xpath',
      value: '//button[normalize-space()="Save"]',
      label: 'Save'
    })
  })

  it('menu labels are the plain-words set, in the same order', () => {
    showAssertionContextMenu(null, {
      selector: '#c',
      strategy: 'css',
      inputType: 'checkbox'
    })
    const labels = (items: MenuItemConstructorOptions[]): unknown[] =>
      items.filter((i) => i.type !== 'separator').map((i) => i.label)
    const wait = template.find((i) => i.submenu)!
    expect(labels(template)).toEqual(
      [
        'header',
        'wait',
        'visible',
        'hidden',
        'enabled',
        'checked',
        'textIs',
        'textContains',
        'valueIs',
        'titleIs',
        'urlContains'
      ].map(t)
    )
    expect(labels(wait.submenu as MenuItemConstructorOptions[])).toEqual(
      ['waitAppears', 'waitDisappears', 'waitEnabled'].map(t)
    )
    expect(t('header')).toBe('Add a validation')
    expect(t('textIs')).toBe('Check its text is exactly…')
  })
})
