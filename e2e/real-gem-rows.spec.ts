import { createServer, type Server } from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect } from './electronApp'
import { goToNewProject } from './helpers/navigation'
import { runInstallingWhenAsked } from './helpers/real-install'

// Rows and list items on the real gem: a project made by `raider new`, a recording against a
// local page, a run of it, then the page's rows the other way around: the same test passes
// again, and "Record from here" acts on the same rows.
//
// Opt-in: it needs Ruby with ruby_raider >= 4.3 installed, Chrome, and the network for the
// first bundle install. When packages are missing it installs only with GEM_HOME set to a
// throwaway folder, never into your own Ruby.
//   RAIDER_REAL_GEM=1 npx playwright test e2e/real-gem-rows.spec.ts

const REAL = process.env.RAIDER_REAL_GEM === '1'
const PROJECT = 'raider_rows_e2e'
const html = fs.readFileSync(path.join(__dirname, 'fixtures/real-rows.html'), 'utf-8')

test.describe('Real gem: rows', () => {
  test.skip(!REAL, 'set RAIDER_REAL_GEM=1 to run against the installed ruby_raider')
  test.setTimeout(15 * 60_000)

  let folder: string
  let server: Server
  let pageUrl: string
  let reversed = false
  /** What was clicked on the page since the last look, as the page told the server */
  let done: string[] = []
  const whatWasDone = (): string[] => done.splice(0)

  test.beforeAll(async () => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'raider-real-rows-'))
    server = createServer((req, res) => {
      if (req.method === 'POST') {
        done.push(decodeURIComponent((req.url ?? '').split('?')[1] ?? ''))
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html.replace('%REVERSED%', reversed ? 'yes' : 'no'))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  })

  test.afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    fs.rmSync(folder, { recursive: true, force: true })
  })

  async function waitForRecorderPage(app: ElectronApplication): Promise<void> {
    await expect
      .poll(
        () =>
          app.evaluate(({ webContents }, u) => {
            const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')
            return Boolean(guest && guest.getURL() === u && !guest.isLoading())
          }, pageUrl),
        { timeout: 60_000 }
      )
      .toBe(true)
  }

  /** A trusted click in the middle of `selector`; resolves to the tag name under the pointer. */
  const userClicks = (app: ElectronApplication, selector: string): Promise<string> =>
    app.evaluate(async ({ webContents }, css) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
      const { x, y, hit } = await guest.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(css)})
        el.scrollIntoView({ block: 'center' })
        const r = el.getBoundingClientRect()
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2)
        return { x, y, hit: document.elementFromPoint(x, y).tagName.toLowerCase() }
      })()`)
      guest.focus()
      guest.sendInputEvent({ type: 'mouseMove', x, y })
      guest.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      guest.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      return hit
    }, selector)

  /** Selects what the focused field holds and types over it. */
  const userReplacesText = (app: ElectronApplication, text: string): Promise<void> =>
    app.evaluate(({ webContents }, keys) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
      guest.selectAll()
      for (const keyCode of keys) {
        guest.sendInputEvent({ type: 'keyDown', keyCode })
        guest.sendInputEvent({ type: 'char', keyCode })
        guest.sendInputEvent({ type: 'keyUp', keyCode })
      }
    }, text.split(''))

  async function runPasses(page: Page): Promise<void> {
    await runInstallingWhenAsked(page)
    await expect(page.getByTestId('run-phase')).not.toHaveText('Passed')
    await expect(page.getByTestId('run-phase')).toHaveText('Passed', { timeout: 10 * 60_000 })
  }

  test('a recorded test follows its rows when the page puts them in another order', async ({
    electronApp,
    page
  }) => {
    await goToNewProject(page)
    await page.getByPlaceholder('Enter project name').fill(PROJECT)
    // The system's folder dialog can't be driven from here
    await electronApp.evaluate(({ ipcMain }, dir) => {
      ipcMain.removeHandler('select-folder')
      ipcMain.handle('select-folder', async () => dir)
    }, folder)
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(page).toHaveURL(/#\/overview/, { timeout: 180_000 })
    const projectPath = path.join(folder, PROJECT)

    await page.getByRole('button', { name: 'New test', exact: true }).click()
    await page.getByLabel('Test name').fill('Rows')
    await page.getByLabel('Start URL').fill(pageUrl)
    await page.getByRole('button', { name: 'Start recording' }).click()
    await waitForRecorderPage(electronApp)

    const foundBy = page.getByTestId('step-found-by')
    expect(await userClicks(electronApp, '#ada .edit path')).toBe('path')
    await expect(foundBy.nth(0)).toHaveText('Found by row text · "ada@example.com"')
    // Only there when the pencil in Ada's row was the one clicked
    await userClicks(electronApp, '#save')
    await expect(foundBy.nth(1)).toHaveText('Found by role · button "Save Ada"')
    await userClicks(electronApp, '#ada .lead')
    await expect(foundBy.nth(2)).toHaveText('Found by row text · "ada@example.com"')
    expect(await userClicks(electronApp, '#bread label')).toBe('label')
    await expect(foundBy.nth(3)).toHaveText('Found by list item text · "Bread"')
    await userClicks(electronApp, '#adam .remove')
    await expect(foundBy.nth(4)).toHaveText('Found by row text · "Adam"')
    await userClicks(electronApp, '#milk button')
    await expect(foundBy.nth(5)).toHaveText('Found by list item text · "Milk"')
    await userClicks(electronApp, '#rose .grams')
    await userReplacesText(electronApp, '25')
    await userClicks(electronApp, '#order-all')
    await expect(foundBy).toHaveCount(9)
    await expect(foundBy.nth(7)).toHaveText('Found by row text · "Rose tea"')
    await expect(page.getByTestId('step-weak-locator')).toHaveCount(0)
    const actions = [
      'edit Ada',
      'save Ada',
      'remove Adam',
      'buy Milk',
      'order lead=ada gift=bread rose=25 mint=1'
    ]
    await expect.poll(() => done).toEqual(actions)
    whatWasDone()

    await page.getByRole('button', { name: 'Stop & save' }).click()
    await expect(page.getByText('Saved to your project as Rows (spec/rows_spec.rb)')).toBeVisible()
    const specFile = path.join(projectPath, 'spec', 'rows_spec.rb')
    const spec = fs.readFileSync(specFile, 'utf-8')
    for (const line of [
      "driver.find_element(by_role('row', has_text: 'ada@example.com')).find_element(by_role('button', name: 'Edit', exact: true)).click",
      "driver.find_element(by_role('row', has_text: 'Adam')).find_element(by_role('button', name: 'Remove', exact: true)).click",
      "driver.find_element(by_role('listitem', has_text: 'Milk')).find_element(by_role('button', name: 'Buy', exact: true)).click",
      "driver.find_element(by_role('row', has_text: 'Rose tea')).find_element(by_role('textbox', name: 'Grams', exact: true)).send_keys('25')"
    ]) {
      expect(spec).toContain(line)
    }

    await runPasses(page)
    expect(whatWasDone()).toEqual(actions)
    expect(fs.readFileSync(path.join(projectPath, 'Gemfile.lock'), 'utf-8')).toMatch(
      /^ {4}ruby_raider \((4\.([3-9]|\d\d)|[5-9])\./m
    )

    // The other way around
    reversed = true
    await runPasses(page)
    expect(whatWasDone()).toEqual(actions)
    expect(fs.readFileSync(specFile, 'utf-8')).toBe(spec)

    // In the app's own browser too
    await page.getByTestId('step-card').last().locator('..').locator('.cursor-pointer').click()
    await page.getByRole('button', { name: 'Record from here' }).click()
    await expect.poll(() => done, { timeout: 60_000 }).toEqual(actions)
    whatWasDone()

    // RAIDER_REAL_GEM_OUT=<dir> keeps the run's evidence
    const out = process.env.RAIDER_REAL_GEM_OUT
    if (out) {
      fs.mkdirSync(out, { recursive: true })
      for (const file of ['spec/rows_spec.rb', 'raider-results/run.json', 'Gemfile.lock']) {
        fs.copyFileSync(path.join(projectPath, file), path.join(out, path.basename(file)))
      }
    }
  })
})
