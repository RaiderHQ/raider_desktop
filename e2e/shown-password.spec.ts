import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import type { ElectronApplication } from '@playwright/test'
import { test, expect } from './electronApp'
import { goToOverview, mockRubyReady } from './helpers/navigation'
import {
  setupProjectContext,
  mockIPC,
  mockProjectTests,
  setProjectLayout
} from './helpers/ipc-mock'

// A real recording of a login form that shows its password from the start, so Raider never sees
// a password input: only the field's name says what is in it.

const PASSWORD = 'hunter2hunter2'
const form = `<!doctype html><html lang="en"><head><title>Log in</title></head><body>
  <label for="user">Email</label><input id="user" type="text">
  <label for="password">Password</label><input id="password" type="text">
  <label for="hint">Password hint</label><input id="hint" type="text">
  <button type="button">Log in</button></body></html>`
let server: Server
let pageUrl: string

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(form)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  pageUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
})

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

/** Types into the field of the page being recorded, and leaves it */
async function typeInRecorder(app: ElectronApplication, id: string, text: string): Promise<void> {
  await app.evaluate(
    async ({ webContents }, { id, text }) => {
      const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')!
      await guest.executeJavaScript(`document.getElementById('${id}').focus()`)
      await guest.insertText(text)
      await guest.executeJavaScript(`document.getElementById('${id}').blur()`)
    },
    { id, text }
  )
}

test('a password that the page shows from the start is not written into the test', async ({
  page,
  electronApp
}) => {
  await mockRubyReady(electronApp, page)
  await setupProjectContext(page)
  await mockProjectTests(page, [])
  await mockIPC(page, 'getTests', [])
  await setProjectLayout(page, {
    framework: 'rspec',
    automation: 'selenium',
    specPath: 'spec',
    featurePath: 'features',
    helperPath: 'helpers',
    recordable: true
  })
  await goToOverview(page)
  await page.getByRole('button', { name: 'New test', exact: true }).click()
  await page.getByLabel('Test name').fill('Shown password')
  await page.getByLabel('Start URL').fill(pageUrl)
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect
    .poll(
      () =>
        electronApp.evaluate(({ webContents }, url) => {
          const guest = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview')
          return Boolean(guest && guest.getURL() === url && !guest.isLoading())
        }, pageUrl),
      { timeout: 15000 }
    )
    .toBe(true)

  const foundBy = page.getByTestId('step-found-by')
  const typed = { user: 'me@example.com', password: PASSWORD, hint: 'My first pet' }
  for (const [i, [id, text]] of Object.entries(typed).entries()) {
    await typeInRecorder(electronApp, id, text)
    await expect(foundBy).toHaveCount(i + 1)
  }
  await expect(foundBy.nth(1)).toHaveText('Found by role · text box "Password"')
  await expect(page.locator('body')).not.toContainText(PASSWORD)

  await page.getByRole('button', { name: 'Ruby code', exact: true }).click()
  await expect(page.getByText('me@example.com').first()).toBeVisible()
  await expect(page.getByText('My first pet').first()).toBeVisible()
  await expect(page.getByText("ENV.fetch('RAIDER_SECRET_").first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText(PASSWORD)
})
