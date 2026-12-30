import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Page } from '@playwright/test'
import { test as base, expect } from './electronApp'
import { goToOverview, goToTest, mockRubyReady } from './helpers/navigation'
import { mockIPC, setProjectPath } from './helpers/ipc-mock'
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
      // Not its real path: Raider reads results only below the temporary folder as the system names it
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'raider-phone-'))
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

  const typed = (): number => appium.received.filter(({ body }) => body.text === DEMO.user).length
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

const inspectPanel = (page: Page): ReturnType<Page['getByTestId']> =>
  page.getByTestId('inspect-panel')

async function turnOnInspect(page: Page): Promise<void> {
  await page.getByRole('radio', { name: 'Inspect', exact: true }).click()
  await expect(page.getByTestId('inspect-frame')).toBeVisible()
}

/** What was done on the phone, not only asked of it */
const done = (): string[] =>
  appium.received
    .filter(({ method, path: at }) => method === 'POST' && !/^\/elements?$|^$/.test(at))
    .map(({ path: at }) => at)

test('Inspect sends no click to the phone, and records with the option that was chosen', async ({
  page
}) => {
  await start(page)
  await expect(page.getByTestId('phone-screen')).toHaveAttribute('aria-busy', 'false')
  await turnOnInspect(page)
  const before = done()
  await tap(page, 200, 440)
  const panel = inspectPanel(page)
  await expect(panel.getByRole('heading', { name: 'Login' })).toBeVisible()
  const id = panel.getByTestId('inspect-option').filter({ hasText: 'login-button' }).first()
  await expect(id.getByRole('radio')).toBeChecked()
  await expect(id).toContainText('Checked on the phone')
  // Four elements say "Login"
  await expect(panel.getByRole('radio', { name: /^Text "Login"/ })).toBeDisabled()

  const box = (await page.getByTestId('phone-screen').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.7)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3, { steps: 4 })
  await page.mouse.up()
  await page.mouse.wheel(0, 300)
  await panel.getByRole('radio', { name: /^Text and type/ }).check()
  await expect(
    panel.getByTestId('inspect-option').filter({ hasText: 'Text and type' })
  ).toContainText('Checked on the phone')
  expect(done()).toEqual(before)
  await expect(steps(page)).not.toContainText('Tap')
  await expect(steps(page)).not.toContainText('Swipe')

  await panel.getByRole('button', { name: 'Tap it' }).click()
  await expect(steps(page)).toContainText('Tap "Login"')
  expect(done().length).toBeGreaterThan(before.length)
  await page.getByRole('button', { name: 'Stop & save' }).click()
  const spec = path.join(project(), 'spec', 'buys_a_phone_spec.rb')
  await expect.poll(() => fs.existsSync(spec)).toBe(true)
  const ruby = fs.readFileSync(spec, 'utf-8')
  expect(ruby).toContain('label == ')
  expect(ruby).not.toContain('login-button')
})

test('Inspect has room for the note about closed messages, also in a small window', async ({
  electronApp,
  page
}) => {
  await start(page)
  await turnOnInspect(page)
  const note = page.getByRole('note').filter({ hasText: "closes the app's messages" })
  for (const [width, height] of [
    [1280, 900],
    [640, 480]
  ]) {
    await electronApp.evaluate(
      ({ BrowserWindow }, size) => {
        const [window] = BrowserWindow.getAllWindows()
        window.setContentSize(size.width, size.height)
      },
      { width, height }
    )
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width)
    const whole = (await note.boundingBox())!
    const text = (await note.getByRole('status').boundingBox())!
    // One word in each line, beside the button, was a sixth of it
    expect(text.width).toBeGreaterThan(whole.width * 0.6)
  }
})

test('Inspect finds elements by their words, and goes from the tree to the picture and back', async ({
  page
}) => {
  await start(page)
  await expect(page.getByTestId('phone-screen')).toHaveAttribute('aria-busy', 'false')
  await turnOnInspect(page)
  const heading = inspectPanel(page).getByRole('heading')
  await page.getByRole('searchbox', { name: 'Search' }).fill('INPUT')
  await expect(page.getByRole('search')).toContainText('2 found')
  await expect(page.getByTestId('search-outline')).toHaveCount(2)
  await page.getByRole('button', { name: 'Next one found' }).click()
  await expect(heading).toHaveText('Username input')
  await page.getByRole('button', { name: 'Next one found' }).click()
  await expect(heading).toHaveText('Password input')

  await page.getByRole('button', { name: 'Advanced' }).click()
  const tree = page.getByRole('tree', { name: 'All elements' })
  await expect(tree.getByRole('treeitem', { selected: true })).toContainText('password-input')
  await tree.getByRole('treeitem').filter({ hasText: '#username-input' }).click()
  await expect(heading).toHaveText('Username input')
  await expect(page.getByTestId('inspect-outline')).toBeVisible()
  await tap(page, 200, 440)
  await expect(tree.getByRole('treeitem', { selected: true })).toContainText('login-button')

  await page.getByRole('radio', { name: 'Use the app' }).click()
  await expect(page.getByTestId('inspect-outline')).toHaveCount(0)
})

test('Inspect gives a failed step another element, found by the chosen option', async ({
  page
}) => {
  await start(page)
  await tap(page, 200, 440)
  await expect(steps(page)).toContainText('Tap "Login"')
  await page.getByRole('button', { name: 'Stop & save' }).click()
  await expect(page.getByTestId('phone-recorder')).toHaveCount(0)
  const file = 'spec/buys_a_phone_spec.rb'
  const spec = path.join(project(), file)
  await expect.poll(() => fs.existsSync(spec)).toBe(true)
  expect(fs.readFileSync(spec, 'utf-8')).toContain('login-button')

  // As if a run had failed at that tap
  const saved = path.join(project(), '.raider', 'tests', `${file}.json`)
  // Written after the spec
  await expect.poll(() => fs.existsSync(saved)).toBe(true)
  const { id, steps: recorded } = JSON.parse(fs.readFileSync(saved, 'utf-8'))
  const index = recorded.length - 1
  fs.mkdirSync(path.join(project(), 'raider-results'))
  fs.writeFileSync(
    path.join(project(), 'raider-results', 'run.json'),
    JSON.stringify({
      schema_version: 1,
      run: { finished_at: new Date(Date.now() + 3_600_000).toISOString() },
      results: [
        {
          identifier: `./${file}[1:1]`,
          full_name: 'Buys a phone',
          file_path: `./${file}`,
          line_number: 1,
          status: 'failed',
          failure: { message: 'no such element', backtrace: [`./${file}:1`] }
        }
      ]
    })
  )
  await mockIPC(page, 'mapFailedStep', { stepId: recorded[index].id, index })
  await mockIPC(page, 'loadTrace', { trace: [] })
  await goToOverview(page)
  await goToTest(page, `id:${id}`)

  await page
    .getByTestId('failed-step-panel')
    .getByRole('button', { name: 'Re-pick element' })
    .click()
  // What is selected before picking begins is forgotten
  await expect(page.getByText(/^Click the element step \d+ should use/)).toBeVisible({
    timeout: 15_000
  })
  await turnOnInspect(page)
  await tap(page, 200, 280)
  const panel = inspectPanel(page)
  await panel.getByRole('radio', { name: /^Text "Username input"/ }).check()
  await expect(panel.getByRole('button', { name: 'Tap it' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Use it for this step' }).click()
  await expect.poll(() => fs.readFileSync(spec, 'utf-8')).toContain('Username input')
  expect(fs.readFileSync(spec, 'utf-8')).not.toContain('login-button')
})
