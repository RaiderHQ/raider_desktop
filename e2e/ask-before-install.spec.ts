import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ElectronApplication, Page } from '@playwright/test'
import { test as base, expect } from './electronApp'
import { mockRubyReady } from './helpers/navigation'
import { mockProjectTests, setProjectPath } from './helpers/ipc-mock'

// The real runner with a stand-in for Ruby: it logs what it is asked to do, and "installing"
// only writes a file. Nothing here can reach the Ruby on this computer: the app gets the
// stand-in's path, and GEM_HOME, GEM_PATH and BUNDLE_PATH point into the test's own folder.
let root: string
let ruby: string
let gems: string

const flag = (name: string): string => path.join(root, name)
const calls = (part: string): string[] =>
  (fs.existsSync(flag('log')) ? fs.readFileSync(flag('log'), 'utf-8').split('\n') : []).filter(
    (line) => line.includes(part)
  )

const RUBY = `const fs = require('fs'); const path = require('path')
const root = path.dirname(__dirname); const args = process.argv.slice(2).join(' ')
const flag = (name) => path.join(root, name)
fs.appendFileSync(flag('log'), args.replace(/\\n/g, ' ') + '\\n')
if (args.includes('raider-place:')) {
  const gems = path.join(root, 'gems')
  console.log('raider-place:' + JSON.stringify(['3.4.12', gems, gems]))
} else if (args === '-S bundle check') {
  if (fs.existsSync(flag('no-gemfile'))) { console.error('Could not locate Gemfile'); process.exit(10) }
  if (!fs.existsSync(flag('installed'))) {
    console.error('The following gems are missing\\n * rspec (3.13.2)\\n * ruby_raider (4.3.0)')
    console.error('Install missing gems with \`bundle install\`')
    process.exit(1)
  }
} else if (args === '-S bundle install') {
  fs.writeFileSync(flag('installed'), '')
} else if (args.includes('rspec')) {
  console.log('1 example, 0 failures')
}
`

const test = base.extend<{ standIn: void }>({
  standIn: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use): Promise<void> => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'raider-ask-')))
      gems = path.join(root, 'gems')
      ruby = path.join(root, 'bin', 'ruby')
      fs.mkdirSync(path.dirname(ruby))
      fs.mkdirSync(gems)
      fs.writeFileSync(ruby, `#!${process.execPath}\n${RUBY}`, { mode: 0o755 })
      const names = ['GEM_HOME', 'GEM_PATH', 'BUNDLE_PATH']
      const before = names.map((name) => process.env[name])
      for (const name of names) process.env[name] = gems
      await use()
      names.forEach((name, i) => {
        if (before[i] === undefined) delete process.env[name]
        else process.env[name] = before[i]
      })
      fs.rmSync(root, { recursive: true, force: true })
    },
    { auto: true }
  ],
  // Asks for `standIn` so that the folders are set before the app starts
  electronApp: async ({ standIn, electronApp }, use) => {
    void standIn
    await use(electronApp)
  }
})

async function openProject(app: ElectronApplication, page: Page): Promise<void> {
  await mockRubyReady(app, page)
  await app.evaluate(async ({ ipcMain }, rubyCommand) => {
    ipcMain.removeHandler('is-ruby-installed')
    ipcMain.handle('is-ruby-installed', async () => ({
      success: true,
      rubyVersion: '3.4.12',
      rubyCommand,
      missingGems: []
    }))
  }, ruby)
  await page.reload()
  await page.waitForTimeout(1500)
  const project = path.join(root, 'shop')
  fs.mkdirSync(path.join(project, 'spec'), { recursive: true })
  fs.writeFileSync(path.join(project, 'spec', 'login_spec.rb'), "describe 'Login' do\nend\n")
  fs.writeFileSync(path.join(project, 'Gemfile'), "gem 'rspec'\ngem 'ruby_raider', '~> 4.3'\n")
  await mockProjectTests(page, [{ file: 'spec/login_spec.rb', name: 'Login', ownership: 'code' }])
  await setProjectPath(page, project)
  await page.evaluate(() => (window.location.hash = '/overview'))
  await page.getByRole('button', { name: 'Files', exact: true }).click()
}

const run = (page: Page): Promise<void> => page.getByTitle('Run tests').click()

test.describe('Asking before packages are installed', () => {
  test('Not now installs nothing; Install packages… later installs and runs', async ({
    electronApp,
    page
  }, testInfo) => {
    await openProject(electronApp, page)
    await run(page)

    const question = page.getByRole('dialog', { name: 'Install the packages this project needs?' })
    await expect(question).toBeVisible()
    await expect(question).toContainText('rspec, ruby_raider')
    await expect(question).toContainText('the Ruby on this computer (version 3.4.12)')
    await expect(question).toContainText(gems)
    await expect(question.getByRole('button', { name: 'Not now' })).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath('question.png') })
    await testInfo.attach('question', { path: testInfo.outputPath('question.png') })

    await question.getByRole('button', { name: 'Not now' }).click()
    await expect(question).toHaveCount(0)
    const missing = page.getByTestId('packages-missing')
    await expect(missing).toContainText('Packages are missing')
    await expect(page.getByTestId('run-panel')).toHaveCount(0)
    expect(calls('bundle install')).toEqual([])
    expect(calls('rspec')).toEqual([])
    // The rest of the project still opens
    await page.locator('button').filter({ hasText: 'Dashboard' }).click()
    await page.getByRole('button', { name: 'Files', exact: true }).click()

    await missing.getByRole('button', { name: 'Install packages…' }).click()
    await question.getByRole('button', { name: 'Install', exact: true }).click()
    await expect(page.getByTestId('run-phase')).toHaveText('Passed')
    expect(calls('bundle install')).toHaveLength(1)
    expect(calls('rspec')).toHaveLength(1)

    // All there now: the next run doesn't ask
    await page.getByRole('button', { name: 'Run again' }).click()
    await expect.poll(() => calls('rspec').length).toBe(2)
    await expect(question).toHaveCount(0)
    expect(calls('bundle install')).toHaveLength(1)
  })

  test('Escape means no, and the next run asks again', async ({ electronApp, page }) => {
    await openProject(electronApp, page)
    for (let i = 0; i < 2; i++) {
      await run(page)
      await expect(page.getByTestId('install-packages')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('install-packages')).toHaveCount(0)
    }
    expect(calls('bundle install')).toEqual([])
  })

  test('after a reload nothing was installed, and the way to install is still there', async ({
    electronApp,
    page
  }) => {
    await openProject(electronApp, page)
    await run(page)
    await expect(page.getByTestId('install-packages')).toBeVisible()
    const project = path.join(root, 'shop')
    await page.reload()
    await page.waitForTimeout(1500)
    await setProjectPath(page, project)
    await page.evaluate(() => (window.location.hash = '/overview'))
    await expect(page.getByTestId('install-packages')).toHaveCount(0)
    await expect(page.getByTestId('packages-missing')).toBeVisible()
    expect(calls('bundle install')).toEqual([])
  })

  test('a check that fails for another reason shows it and does not ask', async ({
    electronApp,
    page
  }) => {
    fs.writeFileSync(flag('no-gemfile'), '')
    await openProject(electronApp, page)
    await run(page)
    await expect(page.getByTestId('run-phase')).toHaveText("Couldn't run")
    await expect(page.getByTestId('run-error-reason')).toContainText('Could not locate Gemfile')
    await expect(page.getByTestId('install-packages')).toHaveCount(0)
    expect(calls('bundle install')).toEqual([])
  })
})
