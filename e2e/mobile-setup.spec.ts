import { execFileSync } from 'child_process'
import fs from 'fs'
import { createServer } from 'net'
import os from 'os'
import path from 'path'
import type { ElectronApplication, Page } from '@playwright/test'
import { test as base, expect } from './electronApp'
import { mockRubyReady } from './helpers/navigation'
import { mockProjectTests, setProjectPath } from './helpers/ipc-mock'

// Setting up and starting Appium and a phone, all in main, with stand-ins for the programs it
// starts (npm, Appium itself, Apple's and Android's). Each writes the calls it got to a log.
const FIXTURES = path.join(__dirname, '..', 'test', 'fixtures', 'mobile')
let root: string
let bin: string
let port: number

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })

const LOG = `const fs = require('fs'); const path = require('path'); const root = path.dirname(__dirname)
const name = path.basename(process.argv[1]); const args = process.argv.slice(2)
fs.appendFileSync(path.join(root, 'log'), [name, ...args].join(' ') + '\\n')
const flag = (file) => path.join(root, file)
`

const program = (file: string, body: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `#!${process.execPath}\n${body}`, { mode: 0o755 })
}

const APPIUM = `
const at = process.argv
require('http').createServer((q, r) => {
  const session = q.method === 'POST' && q.url === '/session' && { sessionId: 's1', capabilities: {} }
  if (session) require('fs').appendFileSync(process.env.RAIDER_E2E_ROOT + '/log', 'session\\n')
  r.end(JSON.stringify({ value: session || { ready: true, build: { version: '3.9.1' } } }))
})
  .listen(Number(at[at.indexOf('--port') + 1]), at[at.indexOf('--address') + 1])
require('fs').appendFileSync(process.env.RAIDER_E2E_ROOT + '/log', 'appium ' + [process.pid, ...at.slice(2)].join(' ') + '\\n')
process.once('SIGTERM', () => process.exit(0))
`

function writePrograms(): void {
  fs.symlinkSync(process.execPath, path.join(bin, 'node'))
  program(
    path.join(bin, 'npm'),
    `${LOG}
if (fs.existsSync(flag('npm-hangs'))) {
  console.error('npm http fetch GET 200 https://registry.npmjs.org/a/-/a.tgz 1ms')
  setInterval(() => {}, 1000)
} else {
  for (const [name, version] of Object.entries(JSON.parse(fs.readFileSync('package.json')).dependencies)) {
    const at = path.join('node_modules', name)
    fs.mkdirSync(at, { recursive: true })
    fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, version, bin: { appium: 'index.js' } }))
    fs.writeFileSync(path.join(at, 'index.js'), ${JSON.stringify(APPIUM)})
  }
}`
  )
  program(
    path.join(bin, 'xcode-select'),
    `console.log('/Applications/Xcode.app/Contents/Developer')`
  )
  program(path.join(bin, 'xcodebuild'), `console.log('Xcode 26.0')`)
  program(path.join(bin, 'open'), LOG)
  program(
    path.join(bin, 'plutil'),
    `const values = { CFBundleIdentifier: 'dev.example.shop', CFBundleName: 'Shop', CFBundleExecutable: 'Shop', 'CFBundleSupportedPlatforms.0': 'iPhoneOS' }
const value = values[process.argv[3]]
if (value) console.log(value)
else process.exit(1)`
  )
  program(
    path.join(bin, 'security'),
    `const fs = require('fs'); const pem = fs.readFileSync(process.env.RAIDER_E2E_ROOT + '/team.pem', 'utf-8')
const id = new (require('crypto').X509Certificate)(pem).fingerprint.replaceAll(':', '')
console.log(process.argv[2] === 'find-identity' ? '  1) ' + id + ' "Apple Development: Test (X)"' : pem)`
  )
  program(
    path.join(bin, 'xcrun'),
    `${LOG}
if (args[0] === 'devicectl') {
  const at = flag('on-phone')
  const answer = (result) => fs.writeFileSync(args[args.indexOf('--json-output') + 1], JSON.stringify({ result }))
  const command = args.slice(1, 4).join(' ')
  if (command.startsWith('list devices')) answer({ devices: fs.existsSync(flag('iphone')) ? [JSON.parse(fs.readFileSync(flag('iphone')))] : [] })
  if (command === 'device info lockState') answer({ passcodeRequired: false })
  if (command === 'device info apps') answer({ apps: fs.existsSync(at) ? [{ bundleIdentifier: 'dev.example.shop', url: fs.readFileSync(at, 'utf-8') }] : [] })
  if (command === 'device install app') { fs.writeFileSync(at, 'file:///' + Date.now()); answer({}) }
  process.exit(0)
}
const device = { name: 'iPhone 17', udid: 'U1', isAvailable: true }
if (args[1] === 'list') {
  const listed = args[3] === 'available' || fs.existsSync(flag('booted')) ? [device] : []
  console.log(JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-26-0': listed } }))
}
if (args[1] === 'boot') fs.writeFileSync(flag('booting'), '')
if (args[1] === 'bootstatus') {
  const wait = () => fs.existsSync(flag('phone-hangs')) ? setTimeout(wait, 50) : fs.writeFileSync(flag('booted'), '')
  wait()
}`
  )
  program(
    path.join(bin, 'ruby'),
    `${LOG}
const wait = () => { if (fs.existsSync(flag('tests-hang'))) setTimeout(wait, 50) }
if (args.join(' ').includes('rspec')) wait()`
  )
  const sdk = path.join(root, 'sdk')
  const log = LOG.replace('path.dirname(__dirname)', 'process.env.RAIDER_E2E_ROOT')
  program(
    path.join(sdk, 'emulator', 'emulator'),
    `${log}
if (args[0] === '-list-avds') console.log('Raider_C')
else { fs.writeFileSync(flag('emulator-on'), ''); setTimeout(() => {}, 20000) }`
  )
  program(
    path.join(sdk, 'platform-tools', 'adb'),
    `${log}
const on = fs.existsSync(flag('emulator-on'))
if (args[0] === 'devices') console.log('List of devices attached\\n' + 'R58M\\tdevice\\n' + (on ? 'emulator-5554\\tdevice' : ''))
if (args[2] === 'emu') console.log('Raider_C\\nOK')
if (args[2] === 'shell') console.log('1')`
  )
  program(path.join(root, 'jdk', 'bin', 'java'), '')
  const avd = path.join(root, 'avd', 'Raider_C.avd')
  fs.mkdirSync(avd, { recursive: true })
  fs.writeFileSync(
    path.join(avd, 'config.ini'),
    'avd.ini.displayname=Raider C\nimage.sysdir.1=system-images/android-35/x/\n'
  )
}

// Before the app starts: it reads these once
const test = base.extend<{ programs: void }>({
  programs: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use): Promise<void> => {
      root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'raider-setup-')))
      bin = path.join(root, 'bin')
      fs.mkdirSync(bin)
      port = await freePort()
      writePrograms()
      const env = {
        RAIDER_TEST_TOOLS: bin,
        RAIDER_TEST_APPIUM_PORT: String(port),
        RAIDER_E2E_ROOT: root,
        ANDROID_HOME: path.join(root, 'sdk'),
        ANDROID_AVD_HOME: path.join(root, 'avd'),
        JAVA_HOME: path.join(root, 'jdk')
      }
      const before = { ...process.env }
      Object.assign(process.env, env)
      await use()
      for (const name of Object.keys(env)) {
        if (before[name] === undefined) delete process.env[name]
        else process.env[name] = before[name]
      }
      fs.rmSync(root, { recursive: true, force: true })
    },
    { auto: true }
  ],
  // Asks for `programs` so that they are there before the app starts
  electronApp: async ({ programs, electronApp }, use) => {
    void programs
    await use(electronApp)
  }
})

const log = (): string[] => {
  const file = path.join(root, 'log')
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8').trim().split('\n') : []
}
const calls = (start: string): string[] => log().filter((line) => line.startsWith(start))
/** Without the check of the packages, which comes before the phone */
const testRuns = (): string[] => calls('ruby').filter((line) => line.includes('rspec'))
const flag = (name: string): string => path.join(root, name)

async function openProject(
  app: ElectronApplication,
  page: Page,
  platform: 'ios' | 'android'
): Promise<void> {
  await mockRubyReady(app, page)
  // A Ruby that does nothing: these tests end where the project's own run begins
  await app.evaluate(
    async ({ ipcMain }, rubyCommand) => {
      ipcMain.removeHandler('is-ruby-installed')
      ipcMain.handle('is-ruby-installed', async () => ({
        success: true,
        rubyVersion: '3.4.0',
        rubyCommand,
        missingGems: []
      }))
    },
    path.join(bin, 'ruby')
  )
  await page.reload()
  await page.waitForTimeout(1500)
  const project = path.join(root, 'shop')
  fs.mkdirSync(path.join(project, 'config'), { recursive: true })
  fs.mkdirSync(path.join(project, 'spec'))
  fs.writeFileSync(path.join(project, 'spec', 'login_spec.rb'), "describe 'Login' do\nend\n")
  fs.writeFileSync(
    path.join(project, 'Gemfile'),
    "gem 'appium_lib'\ngem 'rspec'\ngem 'ruby_raider', '~> 4.3'\n"
  )
  const app_ = platform === 'ios' ? 'Shop.app' : 'shop.apk'
  fs.writeFileSync(path.join(project, app_), '')
  const [name, version] = platform === 'ios' ? ['iPhone 17', '26.0'] : ['Raider C', '15']
  const caps = fs
    .readFileSync(path.join(FIXTURES, `${platform}-4.3.capabilities.yml`), 'utf-8')
    .replace(/(deviceName:).*/, `$1 '${name}'`)
    .replace(/(platformVersion:).*/, `$1 '${version}'`)
    .replace(/(\sapp:).*/, `$1 '${app_}'`)
  fs.writeFileSync(path.join(project, 'config', 'capabilities.yml'), caps)
  await mockProjectTests(page, [{ file: 'spec/login_spec.rb', name: 'Login', ownership: 'code' }])
  await setProjectPath(page, project)
  await page.evaluate(() => (window.location.hash = '/overview'))
  await expect(page.getByTestId('mobile-setup')).toBeVisible()
}

async function setUp(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Set up Appium' }).click()
  await expect(page.getByText(/appium 3\.9\.1 and .* from registry\.npmjs\.org/)).toBeVisible()
  await page.getByRole('button', { name: 'Download and set up' }).click()
}

const run = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByTitle('Run tests').click()
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test.describe('Getting a phone ready', () => {
  test('sets up Appium, starts it and the simulator, and stops only Appium on quit', async ({
    electronApp,
    page
  }) => {
    await openProject(electronApp, page, 'ios')
    const list = page.getByTestId('mobile-setup')
    await expect(list).toContainText('2 things to do before the first run')
    // Opening a project starts and downloads nothing
    expect(calls('npm')).toEqual([])
    expect(calls('xcrun simctl boot')).toEqual([])

    // A run says the same, before anything is started
    await run(page)
    await expect(page.getByTestId('mobile-not-ready')).toContainText('Raider can set it up')
    await setUp(page)
    await expect(page.getByTestId('mobile-not-ready')).toContainText('Everything is ready')
    expect(calls('npm')).toHaveLength(1)
    expect(calls('npm')[0]).toContain('--ignore-scripts')

    fs.writeFileSync(flag('phone-hangs'), '')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByTestId('mobile-preparing')).toContainText('Waiting for iPhone 17')
    fs.rmSync(flag('phone-hangs'))
    await expect(page.getByTestId('run-panel')).toBeVisible()
    await expect.poll(() => testRuns().length).toBeGreaterThan(0)
    expect(calls('xcrun simctl boot U1')).toHaveLength(1)
    expect(calls('open')).toEqual(['open -a Simulator --args -CurrentDeviceUDID U1'])

    const pid = Number(calls('appium')[0].split(' ')[1])
    expect(alive(pid)).toBe(true)
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().forEach((w) => w.destroy())
    )
    await electronApp.close().catch(() => undefined)
    await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false)
    expect(log().some((line) => /shutdown|erase|delete/.test(line))).toBe(false)
  })

  test('a cancelled setup stops npm, leaves nothing behind and can be started again', async ({
    electronApp,
    page
  }) => {
    await openProject(electronApp, page, 'ios')
    const userData = await electronApp.evaluate(({ app }) => app.getPath('userData'))
    fs.writeFileSync(flag('npm-hangs'), '')
    await setUp(page)
    await expect(page.getByTestId('appium-setup-progress')).toContainText('1 part downloaded')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Set up Appium' })).toBeVisible()
    expect(fs.readdirSync(userData).filter((name) => name.startsWith('appium'))).toEqual([])
    expect(execFileSync('ps', ['-A', '-o', 'command=']).toString()).not.toContain(`${bin}/npm`)
    fs.rmSync(flag('npm-hangs'))
    await setUp(page)
    await expect(page.getByTestId('mobile-setup')).toContainText('Everything is ready')
  })

  test('starting the phone can be cancelled, and the run does not begin', async ({
    electronApp,
    page
  }) => {
    await openProject(electronApp, page, 'ios')
    await setUp(page)
    await expect(page.getByTestId('mobile-setup')).toContainText('Everything is ready')
    fs.writeFileSync(flag('phone-hangs'), '')
    await run(page)
    await page.getByTestId('mobile-preparing').getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByTestId('mobile-preparing')).toHaveCount(0)
    await expect(page.getByTitle('Run tests')).toBeEnabled()
    expect(testRuns()).toEqual([])
  })

  test('starts the emulator an Android project names, and gives Appium that one only', async ({
    electronApp,
    page
  }) => {
    fs.writeFileSync(flag('tests-hang'), '')
    await openProject(electronApp, page, 'android')
    await setUp(page)
    await expect(page.getByTestId('mobile-setup')).toContainText('Everything is ready')
    await run(page)
    await expect.poll(() => testRuns().length).toBeGreaterThan(0)
    expect(calls('emulator -avd')).toEqual(['emulator -avd Raider_C -no-snapshot-save'])
    expect(calls('npm')).toHaveLength(1)

    // A real phone is connected too
    const pid = (n: number): number => Number(calls('appium')[n].split(' ')[1])
    expect(calls('appium')[0]).toContain('--default-capabilities {"appium:udid":"emulator-5554"}')
    expect(alive(pid(0))).toBe(true)
    fs.rmSync(flag('tests-hang'))
    await expect.poll(() => alive(pid(0)), { timeout: 10_000 }).toBe(false)

    // Appium goes even when the app dies without a chance to stop it
    fs.writeFileSync(flag('tests-hang'), '')
    await page.getByRole('button', { name: 'Run again' }).click()
    await expect.poll(() => calls('appium').length).toBe(2)
    expect(alive(pid(1))).toBe(true)
    electronApp.process().kill('SIGKILL')
    await expect.poll(() => alive(pid(1)), { timeout: 10_000 }).toBe(false)
    fs.rmSync(flag('tests-hang'))
  })

  test("runs on the user's own iPhone, without deleting the app or replacing it unasked", async ({
    electronApp,
    page
  }) => {
    const udid = '00008140-000000000000001C'
    const subject = '/CN=Apple Development: Test/OU=TEAM123456/O=Test'
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', subject].concat([
        '-keyout',
        flag('team.key'),
        '-out',
        flag('team.pem')
      ]),
      { stdio: 'ignore' }
    )
    const connected = {
      hardwareProperties: { udid, reality: 'physical', deviceType: 'iPhone' },
      connectionProperties: { transportType: 'wired', pairingState: 'paired' },
      deviceProperties: {
        name: 'Test iPhone',
        osVersionNumber: '27.2',
        developerModeStatus: 'enabled'
      }
    }
    fs.writeFileSync(flag('iphone'), JSON.stringify(connected))
    // The user's own copy of the app
    fs.writeFileSync(flag('on-phone'), 'file:///from-xcode')
    await openProject(electronApp, page, 'ios')
    await setUp(page)
    await expect(page.getByTestId('mobile-setup')).toContainText('Everything is ready')
    const project = path.join(root, 'shop')
    fs.rmSync(path.join(project, 'Shop.app'))
    fs.mkdirSync(path.join(project, 'Shop.app'))
    fs.writeFileSync(path.join(project, 'Shop.app', 'Shop'), 'one')
    const settings = path.join(project, 'config', 'capabilities.yml')
    const before = fs.readFileSync(settings, 'utf-8')

    await page.getByRole('button', { name: 'Files', exact: true }).click()
    await page.getByLabel('Device', { exact: true }).selectOption(`iphone:${udid}`)
    await expect(page.getByTestId('iphone-options')).toBeVisible()
    expect(fs.readFileSync(settings, 'utf-8')).toBe(before)

    await run(page)
    const message = page.getByTestId('mobile-not-ready')
    await expect(message).toContainText('Test iPhone')
    await expect(message.getByRole('button', { name: 'Run anyway' })).toHaveCount(0)
    expect(calls('xcrun devicectl device install')).toEqual([])
    expect(calls('appium')).toEqual([])
    expect(testRuns()).toEqual([])
    await message.getByRole('button', { name: 'Replace and run' }).click()
    await expect.poll(() => testRuns().length).toBeGreaterThan(0)
    expect(calls('xcrun devicectl device install')).toHaveLength(1)
    expect(calls('session')).toHaveLength(1)
    expect(calls('xcrun simctl boot')).toEqual([])
    const defaults = JSON.parse(calls('appium')[0].match(/\{.*?\}/)![0])
    expect(defaults).toMatchObject({ 'appium:udid': udid, 'appium:noReset': true })

    // Its own copy needs no question
    await page.getByRole('button', { name: 'Run again' }).click()
    await expect.poll(() => calls('session').length).toBe(2)
    expect(calls('xcrun devicectl device install')).toHaveLength(1)
    expect(log().some((line) => line.includes('uninstall'))).toBe(false)
  })
})
