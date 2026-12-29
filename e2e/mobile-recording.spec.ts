import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Page } from '@playwright/test'
import { test as base, expect } from './electronApp'
import { mockRubyReady } from './helpers/navigation'
import { setProjectPath } from './helpers/ipc-mock'
import { DEMO, startFakeAppium, type FakeAppium } from '../test/helpers/fakeAppium'

// Recording on a phone, all in main, against a stand-in for Appium that shows the real screens
// of an app and logs in. The iPhone is a stand-in for Apple's own tools.
const FIXTURES = path.join(__dirname, '..', 'test', 'fixtures', 'mobile')
let root: string
let appium: FakeAppium

const program = (name: string, body: string): void =>
  fs.writeFileSync(path.join(root, 'bin', name), `#!${process.execPath}\n${body}`, { mode: 0o755 })

const test = base.extend<{ phone: void }>({
  phone: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use): Promise<void> => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'raider-phone-')))
      fs.mkdirSync(path.join(root, 'bin'))
      fs.symlinkSync(process.execPath, path.join(root, 'bin', 'node'))
      program('xcode-select', `console.log('/Applications/Xcode.app/Contents/Developer')`)
      program('xcodebuild', `console.log('Xcode 26.0')`)
      program(
        'xcrun',
        `const device = { name: 'iPhone 17', udid: 'U1', isAvailable: true, state: 'Booted' }
if (process.argv[3] === 'list') console.log(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-0': [device] } }))`
      )
      appium = await startFakeAppium('ios')
      const env = {
        RAIDER_TEST_TOOLS: path.join(root, 'bin'),
        RAIDER_TEST_APPIUM_PORT: String(appium.port),
        RAIDER_SECRET_PASSWORD_INPUT: DEMO.password
      }
      Object.assign(process.env, env)
      await use()
      for (const name of Object.keys(env)) delete process.env[name]
      await appium.close()
      fs.rmSync(root, { recursive: true, force: true })
    },
    { auto: true }
  ],
  // Asks for `phone` so that it is there before the app starts
  electronApp: async ({ phone, electronApp }, use) => {
    void phone
    await use(electronApp)
  }
})

const project = (): string => path.join(root, 'shop')

test.beforeEach(async ({ electronApp, page }) => {
  await mockRubyReady(electronApp, page)
  for (const folder of ['config', 'spec']) {
    fs.mkdirSync(path.join(project(), folder), { recursive: true })
  }
  fs.writeFileSync(
    path.join(project(), 'Gemfile'),
    "gem 'appium_lib'\ngem 'rspec'\ngem 'ruby_raider', '~> 4.3'\n"
  )
  fs.writeFileSync(path.join(project(), 'Shop.app'), '')
  const caps = fs
    .readFileSync(path.join(FIXTURES, 'ios-4.3.capabilities.yml'), 'utf-8')
    .replace(/(deviceName:).*/, "$1 'iPhone 17'")
    .replace(/(platformVersion:).*/, "$1 '26.0'")
    .replace(/(\sapp:).*/, "$1 'Shop.app'")
  fs.writeFileSync(path.join(project(), 'config', 'capabilities.yml'), caps)
  await setProjectPath(page, project())
  await page.evaluate(() => (window.location.hash = '/overview/tests/new'))
})

/** Clicks the picture at a point of the phone's screen, 402 by 874 */
async function tap(page: Page, x: number, y: number): Promise<void> {
  const picture = page.getByTestId('phone-screen')
  await expect(picture).toHaveAttribute('aria-busy', 'false')
  const box = (await picture.boundingBox())!
  await picture.click({ position: { x: (x / 402) * box.width, y: (y / 874) * box.height } })
}

async function start(page: Page): Promise<void> {
  await expect(page.getByRole('textbox')).toHaveCount(1)
  await page.getByRole('textbox', { name: 'Test name' }).fill('Buys a phone')
  await page.getByRole('button', { name: 'Start recording' }).click()
  await expect(page.getByTestId('phone-screen')).toBeVisible({ timeout: 15_000 })
}

const steps = (page: Page): ReturnType<Page['getByTestId']> => page.getByTestId('recording-steps')

async function logIn(page: Page): Promise<void> {
  await tap(page, 200, 280)
  await page.getByTestId('phone-typing').getByRole('textbox').fill(DEMO.user)
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await expect(steps(page)).toContainText(`Type "${DEMO.user}"`)
  await tap(page, 200, 360)
  const password = page.getByTestId('phone-typing').locator('input')
  await expect(password).toHaveAttribute('type', 'password')
  await password.fill(DEMO.password)
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await expect(steps(page)).toContainText('Type secret')
  await tap(page, 200, 440)
  await expect(steps(page)).toContainText('Tap "Login"')
}

const filesWith = (folder: string, text: string): string[] =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => fs.readFileSync(file).includes(text))

test('records a login and a check, and saves a test without the password', async ({
  electronApp,
  page
}) => {
  await start(page)
  await expect(steps(page)).toContainText('Open the app')
  await logIn(page)

  // The menu is the system's own, so its item is chosen for the user
  await electronApp.evaluate(({ Menu }) => {
    Menu.prototype.popup = function (): void {
      this.items.find(({ label }) => label === 'Check its text is exactly…')?.click()
    }
  })
  await page.getByRole('button', { name: 'Add validation' }).click()
  await tap(page, 100, 222)
  await page.getByRole('button', { name: 'Add check' }).click()
  await expect(steps(page)).toContainText('has text equal to')

  await page.getByRole('button', { name: 'Stop & save' }).click()
  const spec = path.join(project(), 'spec', 'buys_a_phone_spec.rb')
  await expect.poll(() => fs.existsSync(spec)).toBe(true)
  const ruby = fs.readFileSync(spec, 'utf-8')
  expect(ruby).toContain("driver.find_element(accessibility_id: 'login-button').click")
  expect(ruby).toContain("ENV.fetch('RAIDER_SECRET_")
  expect(ruby).toContain('have_text(')
  expect(filesWith(project(), DEMO.password)).toEqual([])
  await expect.poll(() => appium.sessions).toBe(0)
})

test('records from the end of a saved test, after running its steps on the phone', async ({
  page
}) => {
  await start(page)
  await tap(page, 200, 280)
  await page.getByTestId('phone-typing').getByRole('textbox').fill(DEMO.user)
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await expect(steps(page)).toContainText(`Type "${DEMO.user}"`)
  await page.getByRole('button', { name: 'Stop & save' }).click()
  await expect(page.getByTestId('phone-recorder')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeEnabled()
  await expect.poll(() => appium.sessions).toBe(0)

  const typed = (): number =>
    appium.received.filter(({ body }) => body.text === DEMO.user).length
  expect(typed()).toBe(1)
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await expect.poll(typed, { timeout: 15_000 }).toBe(2)
  await tap(page, 200, 440)
  await expect(steps(page)).toContainText('Tap "Login"')
  await expect(steps(page)).toContainText(`Type "${DEMO.user}"`)
})

test('a drag is a swipe, and quitting ends the session', async ({ electronApp, page }) => {
  await start(page)
  await logIn(page)
  const picture = page.getByTestId('phone-screen')
  await expect(picture).toHaveAttribute('aria-busy', 'false')
  const box = (await picture.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.7)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3, { steps: 4 })
  await page.mouse.up()
  await expect(steps(page)).toContainText('Swipe up')
  expect(appium.sessions).toBe(1)
  await electronApp.close()
  await expect.poll(() => appium.sessions).toBe(0)
})
