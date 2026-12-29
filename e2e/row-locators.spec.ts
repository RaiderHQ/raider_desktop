import { createServer, type Server } from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { test, expect } from './electronApp'
import { goToOverview, mockRubyReady } from './helpers/navigation'
import { setProjectPath } from './helpers/ipc-mock'

// Table rows and list items found by their text, recorded for real: the page is served over
// http, the recorder's preload picks each locator from trusted mouse and keyboard input, and the
// project is a real folder, whose Gemfile.lock tells main which ruby_raider it has.

const fixtureHtml = fs.readFileSync(path.join(__dirname, 'fixtures/row-locators.html'), 'utf-8')
let server: Server
let pageUrl: string
let projectDir: string

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(fixtureHtml)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

test.beforeEach(async ({ electronApp, page }) => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'raider-rows-'))
  await mockRubyReady(electronApp, page)
})

test.afterEach(() => {
  fs.rmSync(projectDir, { recursive: true, force: true })
})

/** Opens a project locked to this ruby_raider and starts recording the fixture page. */
async function startRecording(
  app: ElectronApplication,
  page: Page,
  gemVersion: string
): Promise<void> {
  fs.mkdirSync(path.join(projectDir, 'spec'))
  fs.writeFileSync(
    path.join(projectDir, 'Gemfile'),
    `source 'https://rubygems.org'\ngem 'rspec'\ngem 'ruby_raider', '~> ${gemVersion}'\ngem 'selenium-webdriver'\n`
  )
  fs.writeFileSync(
    path.join(projectDir, 'Gemfile.lock'),
    `GEM\n  remote: https://rubygems.org/\n  specs:\n    ruby_raider (${gemVersion})\n`
  )
  await setProjectPath(page, projectDir)
  await goToOverview(page)
  await page.getByRole('button', { name: 'New test', exact: true }).click()
  await page.getByLabel('Test name').fill('Row locators')
  await page.getByLabel('Start URL').fill(pageUrl)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect
    .poll(
      () =>
        app.evaluate(({ webContents }, u) => {
          const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')
          return Boolean(guest && guest.getURL() === u && !guest.isLoading())
        }, pageUrl),
      { timeout: 15000 }
    )
    .toBe(true)
}

/** Runs a script in the page being recorded, to look at it. */
const inPage = <T>(app: ElectronApplication, script: string): Promise<T> =>
  app.evaluate(({ webContents }, js) => {
    const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
    return guest.executeJavaScript(js)
  }, script) as Promise<T>

/** A trusted click in the middle of `selector`; resolves to the tag name under the pointer. */
async function userClicks(
  app: ElectronApplication,
  selector: string,
  button: 'left' | 'right' = 'left',
  clickCount = 1
): Promise<string> {
  const at = await inPage<{ x: number; y: number; hit: string }>(
    app,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)})
      el.scrollIntoView({ block: 'center' })
      const r = el.getBoundingClientRect()
      const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
      return { x, y, hit: document.elementFromPoint(x, y).tagName.toLowerCase() }
    })()`
  )
  await app.evaluate(
    ({ webContents }, { x, y, button, clickCount }) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
      guest.focus()
      guest.sendInputEvent({ type: 'mouseMove', x, y })
      for (let n = 1; n <= clickCount; n++) {
        guest.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: n })
        guest.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: n })
      }
    },
    { ...at, button, clickCount }
  )
  return at.hit
}

/** Types into the focused field of the page, key by key. */
async function userTypes(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(({ webContents }, keys) => {
    const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
    for (const keyCode of keys) {
      guest.sendInputEvent({ type: 'keyDown', keyCode })
      guest.sendInputEvent({ type: 'char', keyCode })
      guest.sendInputEvent({ type: 'keyUp', keyCode })
    }
  }, text.split(''))
}

/** Right-clicks `selector` and chooses `label`; the native menu is kept, only not drawn. */
async function choosesCheck(
  app: ElectronApplication,
  selector: string,
  label: string
): Promise<void> {
  await app.evaluate(({ Menu }) => {
    const g = global as unknown as { __MENU__?: Electron.Menu }
    g.__MENU__ = undefined
    Menu.prototype.popup = function (this: Electron.Menu): void {
      g.__MENU__ = this
    }
  })
  await userClicks(app, selector, 'right')
  await expect
    .poll(() =>
      app.evaluate(() => Boolean((global as unknown as { __MENU__?: Electron.Menu }).__MENU__))
    )
    .toBe(true)
  await app.evaluate((_electron, text) => {
    const menu = (global as unknown as { __MENU__: Electron.Menu }).__MENU__
    menu.items.find((item) => item.label === text)!.click()
  }, label)
}

const card = (page: Page, index: number): Locator => page.getByTestId('step-card').nth(index)

/** The step's sentence, how it says the element was found, and no position warning. */
async function expectRowStep(step: Locator, sentence: string, foundBy: string): Promise<void> {
  await expect(step).toContainText(sentence)
  await expect(step.getByTestId('step-found-by')).toHaveText(foundBy)
  await expect(step.getByTestId('step-weak-locator')).toHaveCount(0)
}

const showRuby = (page: Page): Promise<void> =>
  page.getByRole('button', { name: 'Ruby code', exact: true }).click()

test('clicks in rows and list items are recorded by the text of the row', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')
  // The first card opens the page
  await expect(page.getByTestId('step-card')).toHaveCount(1)

  const steps = [
    {
      // "Adam" doesn't show "Ada" alone, but her row can't go by "Ada"
      selector: '#ada .remove',
      sentence: 'Click "Remove" in the row with "ada@example.com"',
      foundBy: 'Found by row text · "ada@example.com"',
      ruby: "by_role('row', has_text: 'ada@example.com')).find_element(by_role('button', name: 'Remove', exact: true)).click"
    },
    {
      selector: '#adam .remove',
      sentence: 'Click "Remove" in the row with "Adam"',
      foundBy: 'Found by row text · "Adam"',
      ruby: "by_role('row', has_text: 'Adam')).find_element(by_role('button', name: 'Remove', exact: true)).click"
    },
    {
      selector: '#shopping li:nth-of-type(2) button',
      sentence: 'Click "Buy" in the list item with "Bread"',
      foundBy: 'Found by list item text · "Bread"',
      ruby: "by_role('listitem', has_text: 'Bread')).find_element(by_role('button', name: 'Buy', exact: true)).click"
    },
    {
      // Last: ticking also records the box's change event, as a step of its own
      selector: '#adam input',
      sentence: 'Click the checkbox in the row with "Adam"',
      foundBy: 'Found by row text · "Adam"',
      ruby: "by_role('row', has_text: 'Adam')).find_element(by_role('checkbox')).click"
    }
  ]
  for (const [i, { selector, sentence, foundBy }] of steps.entries()) {
    await userClicks(electronApp, selector)
    // One step at a time, so the steps are in click order
    await expectRowStep(card(page, i + 1), sentence, foundBy)
  }

  await showRuby(page)
  for (const [i, { ruby }] of steps.entries()) {
    await expect(card(page, i + 1)).toContainText(`driver.find_element(${ruby}`)
  }
})

test('a click on an icon is recorded as its button, in a row and outside one', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')

  expect(await userClicks(electronApp, '#adam .edit path')).toBe('path')
  await expect(page.getByTestId('step-card')).toHaveCount(2)
  await expectRowStep(
    card(page, 1),
    'Click "Edit" in the row with "Adam"',
    'Found by row text · "Adam"'
  )

  expect(await userClicks(electronApp, '#settings path')).toBe('path')
  await expect(page.getByTestId('step-card')).toHaveCount(3)
  await expectRowStep(card(page, 2), 'Click "Settings"', 'Found by role · button "Settings"')

  await showRuby(page)
  await expect(card(page, 1)).toContainText(
    "driver.find_element(by_role('row', has_text: 'Adam')).find_element(by_role('button', name: 'Edit', exact: true)).click"
  )
  await expect(card(page, 2)).toContainText(
    "driver.find_element(by_role('button', name: 'Settings', exact: true)).click"
  )
})

test('typing in a row goes by a text that is there on a fresh page', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')

  const quantity = '#cart tr:nth-of-type(1) .quantity'
  // A triple click selects the 1, so the typing replaces it
  await userClicks(electronApp, quantity, 'left', 3)
  await userTypes(electronApp, '25')
  await userClicks(electronApp, '#settings')

  const typed = page.getByTestId('step-card').filter({ hasText: 'Type "25"' })
  await expectRowStep(
    typed,
    'Type "25" into "Quantity" in the row with "Green tea"',
    'Found by row text · "Green tea"'
  )
  // The page did react while typing
  expect(await inPage(electronApp, `document.querySelector('#cart .summary').textContent`)).toBe(
    '25 × Green tea'
  )
  await expect(page.getByTestId('step-weak-locator')).toHaveCount(0)

  // Exactly one row of the page as it is served shows that text
  expect(
    await inPage(
      electronApp,
      `fetch(location.href).then((r) => r.text()).then((html) => {
        const fresh = new DOMParser().parseFromString(html, 'text/html')
        return [...fresh.querySelectorAll('tr')].filter((r) => r.textContent.includes('Green tea')).length
      })`
    )
  ).toBe(1)
})

test('a check of a repeated status goes by its row while the text is the one found', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')
  const status = '#orders tr:nth-of-type(2) .status'
  const dialog = page.getByRole('dialog')

  // The expected text as it is
  await choosesCheck(electronApp, status, 'Check its text is exactly…')
  await expect(dialog.getByRole('textbox')).toHaveValue('Pending')
  await dialog.getByRole('button', { name: 'Add check' }).click()
  await expect(page.getByTestId('step-card')).toHaveCount(2)
  await expectRowStep(
    card(page, 1),
    'Assert that "Pending" in the row with "Order Beta" has text equal to "Pending"',
    'Found by row text · "Order Beta"'
  )

  // Edited: the element can't be found by "Pending" and also be expected to say "Shipped"
  await choosesCheck(electronApp, status, 'Check its text is exactly…')
  await dialog.getByRole('textbox').fill('Shipped')
  await dialog.getByRole('button', { name: 'Add check' }).click()
  await expect(page.getByTestId('step-card')).toHaveCount(3)
  await expect(card(page, 2)).toContainText('has text equal to "Shipped"')
  await expect(card(page, 2)).not.toContainText('in the row with')
  await expect(card(page, 2).getByTestId('step-found-by')).toHaveText(/^Found by (CSS|XPath)$/)

  await showRuby(page)
  await expect(card(page, 1)).toContainText("by_role('row', has_text: 'Order Beta')")
  await expect(card(page, 2)).toContainText('Shipped')
  await expect(card(page, 2)).not.toContainText('Pending')
})

test('a project on ruby_raider 4.2 gets no row locators', async ({ page, electronApp }) => {
  await startRecording(electronApp, page, '4.2.2')

  await userClicks(electronApp, '#adam .remove')
  await expect(page.getByTestId('step-card')).toHaveCount(2)
  await expect(card(page, 1)).toContainText('Click "Remove"')
  await expect(card(page, 1)).not.toContainText('in the row with')
  await expect(card(page, 1).getByTestId('step-found-by')).toHaveText(/^Found by (CSS|XPath)$/)
  await expect(card(page, 1).getByTestId('step-weak-locator')).toBeVisible()

  // An icon's button needs no row when its own name finds it
  await userClicks(electronApp, '#settings path')
  await expect(card(page, 2).getByTestId('step-found-by')).toHaveText(
    'Found by role · button "Settings"'
  )

  await showRuby(page)
  await expect(card(page, 1)).toContainText('driver.find_element(')
  await expect(page.getByText('has_text')).toHaveCount(0)
})
