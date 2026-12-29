import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Page } from '@playwright/test'
import { test, expect } from './electronApp'
import { goToOverview, goToOverviewFiles, mockRubyReady } from './helpers/navigation'
import { mockIPCMultiple, mockProjectTests, setProjectPath } from './helpers/ipc-mock'
import { getStartRequests, mockRunner } from './helpers/run-mock'

// A generated mobile project in a real folder: main detects it from its Gemfile, and reads and
// writes its device settings. Only what depends on this computer is mocked: its devices and
// whether Appium is running.
const FIXTURES = path.join(__dirname, '..', 'test', 'fixtures', 'mobile')
let projectPath: string

const appMissing = {
  error: 'mobileNotReady' as const,
  checks: [
    { id: 'appium' as const, ok: true as const, detail: '' },
    {
      id: 'app' as const,
      ok: false as const,
      detail: 'RaiderTestApp.app',
      problem: 'missing' as const,
      canSkip: false
    }
  ]
}

const capabilities = (): string =>
  fs.readFileSync(path.join(projectPath, 'config', 'capabilities.yml'), 'utf-8')

const tab = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true })

test.beforeEach(async ({ electronApp, page }) => {
  // The startup Ruby check must pass whatever gems the host has (a Missing Gems modal swallows clicks)
  await mockRubyReady(electronApp, page)
  projectPath = fs.mkdtempSync(path.join(os.tmpdir(), 'raider-appium-'))
  fs.writeFileSync(
    path.join(projectPath, 'Gemfile'),
    "source 'https://rubygems.org'\ngem 'appium_lib'\ngem 'rspec'\ngem 'ruby_raider', '~> 4.3'\n"
  )
  fs.mkdirSync(path.join(projectPath, 'config'))
  for (const name of ['capabilities', 'config']) {
    fs.copyFileSync(
      path.join(FIXTURES, `cross_platform-4.3.${name}.yml`),
      path.join(projectPath, 'config', `${name}.yml`)
    )
  }
  fs.mkdirSync(path.join(projectPath, 'spec'))
  fs.writeFileSync(path.join(projectPath, 'spec', 'login_spec.rb'), "describe 'Login' do\nend\n")
  await mockRunner(electronApp, { events: [] })
  await mockIPCMultiple(page, {
    listMobileDevices: [
      { os: 'ios', id: 'U1', name: 'iPhone 17 Pro', version: '26.0' },
      { os: 'ios', id: 'U2', name: 'iPhone SE', version: '18.2' }
    ]
  })
  await mockProjectTests(page, [{ file: 'spec/login_spec.rb', name: 'Login', ownership: 'code' }])
  await setProjectPath(page, projectPath)
  await goToOverview(page)
})

test.afterEach(() => {
  fs.rmSync(projectPath, { recursive: true, force: true })
})

test.describe('Mobile (Appium) project', () => {
  test('opens on its tests, without what is for websites only', async ({ page }) => {
    await expect(page.locator('li[role="button"]').filter({ hasText: 'Login' })).toBeVisible()
    await expect(page.getByTestId('schedules-toggle')).toHaveCount(0)
    await goToOverviewFiles(page)
    await expect(page.getByTestId('device-settings')).toBeVisible()
    for (const text of ['Base URL', 'Headless', 'Parallel']) {
      await expect(page.getByText(text, { exact: true })).toHaveCount(0)
    }
    await tab(page, 'Dashboard').click()
    await expect(page.getByText('Saved logins')).toHaveCount(0)
  })

  test('picking a device writes its name and version, and nothing else', async ({ page }) => {
    const before = capabilities().split('\n')
    await goToOverviewFiles(page)
    await page.getByTestId('device-ios-select').selectOption('U1')
    await expect(page.getByTestId('device-ios-version')).toHaveValue('26.0')
    await expect
      .poll(() =>
        capabilities()
          .split('\n')
          .filter((line, i) => line !== before[i])
          .map((line) => line.trim())
      )
      .toEqual(["platformVersion: '26.0'", "deviceName: 'iPhone 17 Pro'"].sort().reverse())
    expect(capabilities().split('\n')).toHaveLength(before.length)
  })

  test('Run tests on chooses the phone in the project', async ({ page }) => {
    await goToOverviewFiles(page)
    await page.getByTestId('device-run-on').getByRole('radio', { name: 'Android' }).click()
    await expect
      .poll(() => fs.readFileSync(path.join(projectPath, 'config', 'config.yml'), 'utf-8'))
      .toMatch(/^platform: android$/m)
  })

  test('says what Appium lacks, and Run anyway skips the check', async ({
    electronApp,
    page
  }) => {
    await mockRunner(electronApp, {
      events: [],
      startResult: {
        error: 'mobileNotReady',
        checks: [
          { id: 'appium', ok: false, detail: '', problem: 'portTaken', canSkip: true }
        ]
      }
    })
    await goToOverviewFiles(page)
    await page.getByTitle('Run tests').click()
    await expect(page.getByTestId('mobile-not-ready')).toContainText(
      'Another program is using port 4723'
    )
    await page.getByRole('button', { name: 'Run anyway' }).click()
    await expect
      .poll(async () => (await getStartRequests(electronApp)).at(-1))
      .toMatchObject({ skipMobileCheck: true })
  })

  test('Open device settings from a test focuses the app file', async ({ electronApp, page }) => {
    await mockRunner(electronApp, { events: [], startResult: appMissing })
    await mockIPCMultiple(page, {
      openCodeTest: {
        file: 'spec/login_spec.rb',
        examples: [{ name: 'logs in', steps: [] }]
      }
    })
    // Folded away before, so opening them has to unfold them too
    await goToOverviewFiles(page)
    await page.getByTestId('overview-settings-toggle').click()
    await expect(page.getByTestId('device-ios-app')).toBeHidden()
    await tab(page, 'Tests').click()
    await page.locator('li[role="button"]').filter({ hasText: 'Login' }).click()
    await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.getByTestId('mobile-not-ready')).toContainText(
      "Raider can't find the app file RaiderTestApp.app"
    )
    await page.getByRole('button', { name: 'Open device settings' }).click()
    await expect(page.getByTestId('device-ios-app')).toBeFocused()
  })
})
