import { createServer, type Server } from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { test, expect } from './electronApp'
import { goToOverview, goToTest, mockRubyReady } from './helpers/navigation'
import {
  getIPCCalls,
  mockIPC,
  mockIPCCapture,
  mockProjectTests,
  setProjectPath
} from './helpers/ipc-mock'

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

/** Writes the files that make `dir` a project locked to this ruby_raider. */
function createProject(gemVersion: string, dir = projectDir): void {
  fs.mkdirSync(path.join(dir, 'spec'))
  fs.writeFileSync(
    path.join(dir, 'Gemfile'),
    `source 'https://rubygems.org'\ngem 'rspec'\ngem 'ruby_raider', '~> ${gemVersion}'\ngem 'selenium-webdriver'\n`
  )
  fs.writeFileSync(
    path.join(dir, 'Gemfile.lock'),
    `GEM\n  remote: https://rubygems.org/\n  specs:\n    ruby_raider (${gemVersion})\n`
  )
}

/** Opens a project locked to this ruby_raider and starts recording the fixture page. */
async function startRecording(
  app: ElectronApplication,
  page: Page,
  gemVersion: string
): Promise<void> {
  createProject(gemVersion)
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
    await expect(page.getByTestId('step-card')).toHaveCount(i + 2)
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

test('a click in a card or a link on an icon is recorded as what it pressed', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')

  // The heart has a handler of its own: a click on the product link would do something else
  expect(await userClicks(electronApp, '#shoes .heart path')).toBe('path')
  await expect(page.getByTestId('step-card')).toHaveCount(2)
  expect(await inPage(electronApp, 'document.body.dataset.liked')).toBe('yes')
  await expect(card(page, 1)).not.toContainText('Red shoes')
  await expect(card(page, 1).getByTestId('step-found-by')).toHaveText(/^Found by (CSS|XPath)$/)

  // Nothing in this link but the icon and its text for screen readers
  expect(await userClicks(electronApp, '#help path')).toBe('path')
  await expect(page.getByTestId('step-card')).toHaveCount(3)
  await expectRowStep(card(page, 2), 'Click "Help"', 'Found by role · link "Help"')

  await showRuby(page)
  await expect(card(page, 1)).toContainText('.click')
  await expect(card(page, 1)).not.toContainText('Red shoes')
})

test('a checkbox is one click, on the box or on its label', async ({ page, electronApp }) => {
  await startRecording(electronApp, page, '4.3.0')
  const ticked = (selector: string): Promise<boolean> =>
    inPage(electronApp, `document.querySelector('${selector}').checked`)

  await userClicks(electronApp, '#ada input')
  await expect(card(page, 1)).toContainText('Click the checkbox in the row with "ada@example.com"')
  expect(await ticked('#ada input')).toBe(true)

  // The middle of the label is its text
  expect(await userClicks(electronApp, '#news')).toBe('label')
  expect(await ticked('#news input')).toBe(true)

  // This click comes after whatever the other two recorded
  await userClicks(electronApp, '#settings')
  await expect(page.getByTestId('step-card').last()).toContainText('Click "Settings"')
  await expect(page.getByTestId('step-card')).toHaveCount(4)
  await expect(card(page, 2)).toContainText('Send me news')
  await expect(page.getByTestId('step-card').filter({ hasText: 'Type' })).toHaveCount(0)
})

test('typing in a row never goes by a text with a number in it', async ({ page, electronApp }) => {
  await startRecording(electronApp, page, '4.3.0')

  await userClicks(electronApp, '#loose tr:nth-of-type(1) .grams', 'left', 3)
  await userTypes(electronApp, '25')
  await userClicks(electronApp, '#settings')

  await expectRowStep(
    page.getByTestId('step-card').filter({ hasText: 'Type "25"' }),
    'Type "25" into "Grams" in the row with "Rose tea"',
    'Found by row text · "Rose tea"'
  )
  // The page did react, and to the change only
  expect(await inPage(electronApp, `document.querySelector('#loose .summary').textContent`)).toBe(
    'Rose tea for 100.00'
  )
})

test('a step picked again on a button in a row goes by the row', async ({ page, electronApp }) => {
  const file = 'spec/people_spec.rb'
  createProject('4.3.0')
  fs.writeFileSync(path.join(projectDir, file), 'it { expect(1).to eq(2) }\n')
  fs.mkdirSync(path.join(projectDir, 'raider-results'))
  fs.writeFileSync(
    path.join(projectDir, 'raider-results', 'run.json'),
    JSON.stringify({
      schema_version: 1,
      run: { finished_at: new Date(Date.now() + 3_600_000).toISOString() },
      results: [
        {
          identifier: `./${file}[1:1]`,
          full_name: 'People fails',
          file_path: `./${file}`,
          line_number: 14,
          status: 'failed',
          failure: {
            message: 'no such element: Unable to locate element',
            exception_class: 'Selenium::WebDriver::Error::NoSuchElementError',
            backtrace: [`./${file}:14:in \`block (2 levels) in <top (required)>\``]
          }
        }
      ]
    })
  )
  // A saved test that failed at its second step; opening the page, picking and the pick are real
  const steps = [
    { id: 's1', kind: 'navigate', url: pageUrl },
    { id: 's2', kind: 'click', element: { strategy: 'css', value: '#gone', label: 'Remove' } }
  ]
  await setProjectPath(page, projectDir)
  await mockProjectTests(page, [{ file, name: 'People', ownership: 'recorded', testId: 't1' }])
  await mockIPC(page, 'getTests', [
    { id: 't1', name: 'People', url: pageUrl, steps, ownership: 'recorded', file }
  ])
  await mockIPC(page, 'mapFailedStep', { stepId: 's2', index: 1 })
  await mockIPC(page, 'loadTrace', { trace: [] })
  await mockIPCCapture(page, 'saveRecording', {
    success: true,
    test: { id: 't1', name: 'People', file }
  })
  await goToTest(page, 'id:t1')

  const panel = page.getByTestId('failed-step-panel')
  await panel.getByRole('button', { name: 'Re-pick element' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: 'Click the element step 2 should use' })
  ).toBeVisible({ timeout: 20000 })
  await userClicks(electronApp, '#ada .remove')

  await expect.poll(async () => (await getIPCCalls(page, 'saveRecording')).length).toBe(1)
  const [[, saved]] = (await getIPCCalls(page, 'saveRecording')) as [
    [string, { steps: Array<{ element?: { locator?: unknown } }> }]
  ]
  expect(saved.steps[1].element?.locator).toEqual({
    by: 'within',
    container: { role: 'row', text: 'ada@example.com' },
    inner: { by: 'role', role: 'button', name: 'Remove' }
  })
  await expectRowStep(
    card(page, 1),
    'Click "Remove" in the row with "ada@example.com"',
    'Found by row text · "ada@example.com"'
  )
})

test('a row step pasted into a 4.2 project is saved with its XPath fallback', async ({
  page,
  electronApp
}) => {
  await startRecording(electronApp, page, '4.3.0')
  await userClicks(electronApp, '#ada .remove')
  await expect(page.getByTestId('step-card')).toHaveCount(2)
  await page.getByRole('button', { name: 'Stop & save' }).click()
  await expect(page.getByText(/^Saved to your project as/)).toBeVisible()
  expect(fs.readFileSync(path.join(projectDir, 'spec/row_locators_spec.rb'), 'utf-8')).toContain(
    "by_role('row', has_text: 'ada@example.com')"
  )
  await page.getByRole('button', { name: /^Row locators/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Copy/ }).click()

  const older = path.join(projectDir, 'older')
  fs.mkdirSync(older)
  createProject('4.2.2', older)
  fs.writeFileSync(path.join(older, 'spec/other_spec.rb'), "describe 'Other' do\nend\n")
  await setProjectPath(page, older)
  await goToOverview(page)
  await page.getByRole('button', { name: /^Other/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Paste/ }).click()
  await expect(page.getByText('Test pasted.')).toBeVisible()

  const pasted = fs.readFileSync(path.join(older, 'spec/row_locators_copy_spec.rb'), 'utf-8')
  expect(pasted).toContain('driver.find_element(xpath: ')
  expect(pasted).toContain('ada@example.com')
  expect(pasted).not.toContain('has_text')
  expect(pasted).not.toContain('by_role')
})
