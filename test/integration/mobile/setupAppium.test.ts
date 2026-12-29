// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { MobileOs } from '@shared/types/mobile'
import {
  cancelSetup,
  isSettingUp,
  platformsToInstall,
  setUpAppium,
  setupInfo,
  withConnectTime,
  type SetupOptions
} from '../../../src/main/handlers/mobile/setupAppium'
import { fakeTools, installed, nodeFolder, program } from './fakePrograms'

const REPORT = `
const fs = require('fs')
const path = require('path')
fs.writeFileSync(process.env.REPORT, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd(), pid: process.pid }))
`
const GOOD = `${REPORT}
const { dependencies } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
for (const [name, version] of Object.entries(dependencies)) {
  fs.mkdirSync(path.join('node_modules', name), { recursive: true })
  fs.writeFileSync(path.join('node_modules', name, 'package.json'), JSON.stringify({ name, version, bin: { appium: 'index.js' } }))
  console.error('npm http fetch GET 200 https://registry.npmjs.org/' + name + ' 5ms (cache miss)')
  console.error('npm http fetch GET 200 https://registry.npmjs.org/' + name + '/-/a.tgz 5ms (cache miss)')
}
`

let home: string
let data: string
let progress: number[]

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'setup-'))
  data = join(home, 'My Data')
  await mkdir(data)
  progress = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const options = async (
  npm: string | null,
  more: Partial<SetupOptions> = {}
): Promise<SetupOptions> => {
  const bin = await nodeFolder(home).catch(() => join(home, 'bin'))
  if (npm !== null) await program(join(bin, 'npm'), npm)
  return {
    tools: fakeTools(home, async () => 'v24.0.0', {
      REPORT: join(home, 'report'),
      NODE_OPTIONS: '--max-old-space-size=4096'
    }),
    needed: ['ios'],
    userData: data,
    onProgress: (packages) => progress.push(packages),
    freeBytes: async () => 1e12,
    ...more
  }
}
const report = async (): Promise<{
  args: string[]
  env: NodeJS.ProcessEnv
  cwd: string
  pid: number
}> => JSON.parse(await readFile(join(home, 'report'), 'utf-8'))
const leftovers = (): string[] =>
  ['appium', 'appium-setup', 'appium-download'].filter((name) => existsSync(join(data, name)))

describe('what is installed', () => {
  it('is fixed, with only the drivers that are needed', async () => {
    const names = (needed: MobileOs[]): string[] =>
      setupInfo(needed, data).packages.map(({ name, version }) => `${name}@${version}`)
    expect(names(['ios'])).toEqual(['appium@3.9.1', 'appium-xcuitest-driver@12.22.8'])
    expect(names(['android'])).toEqual(['appium@3.9.1', 'appium-uiautomator2-driver@8.7.3'])
    expect(setupInfo(['android', 'ios'], data)).toMatchObject({
      source: 'registry.npmjs.org',
      sizeMb: 230,
      folder: join(data, 'appium'),
      installing: false
    })
  })

  it('keeps a driver that is there already', async () => {
    await installed(join(data, 'appium'), 'appium-uiautomator2-driver')
    expect(await platformsToInstall(['ios'], data)).toEqual(['ios', 'android'])
  })

  it("adds the connect time to the user's own Node.js options", () => {
    expect(withConnectTime()).toBe('--network-family-autoselection-attempt-timeout=5000')
    expect(withConnectTime('--x')).toBe('--x --network-family-autoselection-attempt-timeout=5000')
    const own = '--network-family-autoselection-attempt-timeout=900'
    expect(withConnectTime(own)).toBe(own)
  })
})

describe('setUpAppium', () => {
  it("installs into the app's own folder, without any package's scripts", async () => {
    expect(await setUpAppium(await options(GOOD))).toEqual({ ok: true })
    const { args, env, cwd } = await report()
    expect(args[0]).toBe('install')
    expect(args).toEqual(
      expect.arrayContaining([
        `--prefix=${join(data, 'appium-setup')}`,
        '--global=false',
        '--registry=https://registry.npmjs.org/',
        '--ignore-scripts'
      ])
    )
    expect(cwd).toMatch(/My Data\/appium-setup$/)
    expect(env).toMatchObject({
      APPIUM_SKIP_CHROMEDRIVER_INSTALL: '1',
      APPIUM_HOME: join(data, 'appium-setup'),
      NODE_OPTIONS: '--max-old-space-size=4096 --network-family-autoselection-attempt-timeout=5000'
    })
    expect(leftovers()).toEqual(['appium'])
    const driver = join(data, 'appium/node_modules/appium-xcuitest-driver/package.json')
    expect(JSON.parse(await readFile(driver, 'utf-8')).version).toBe('12.22.8')
    expect(progress.at(-1)).toBe(2)
  })

  it.each([
    ['ENOTFOUND registry.npmjs.org', 'offline'],
    ['npm error ENOSPC: no space left', 'diskFull'],
    ['something else', 'failed']
  ])('after %j keeps the Appium that was there, and a new try works', async (text, error) => {
    await installed(join(data, 'appium'), 'appium', { version: '3.0.0' })
    const failing = `${REPORT}fs.mkdirSync('node_modules'); console.error(${JSON.stringify(text)}); process.exitCode = 1`
    expect(await setUpAppium(await options(failing))).toEqual({ error })
    expect(existsSync(join(data, 'appium-setup'))).toBe(false)
    const kept = join(data, 'appium/node_modules/appium/package.json')
    expect(JSON.parse(await readFile(kept, 'utf-8')).version).toBe('3.0.0')
    expect(await setUpAppium(await options(GOOD))).toEqual({ ok: true })
    expect(JSON.parse(await readFile(kept, 'utf-8')).version).toBe('3.9.1')
  })

  it('stops npm and what it started when cancelled, and can start over', async () => {
    const hangs = `const child = require('child_process').spawn('/bin/sleep', ['300'], { detached: true, stdio: 'ignore' })
${REPORT}fs.writeFileSync(process.env.REPORT + '.child', String(child.pid)); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)`
    const pending = setUpAppium(await options(hangs))
    expect(isSettingUp()).toBe(true)
    expect(await setUpAppium(await options(null))).toEqual({ error: 'busy' })
    await vi.waitFor(() => expect(existsSync(join(home, 'report.child'))).toBe(true))
    const child = Number(await readFile(join(home, 'report.child'), 'utf-8'))
    cancelSetup()
    expect(await pending).toEqual({ error: 'cancelled' })
    for (const pid of [child, (await report()).pid]) {
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow())
    }
    expect(leftovers()).toEqual([])
    expect(await setUpAppium(await options(GOOD))).toEqual({ ok: true })
  }, 15_000)

  it('gives up when nothing arrives any more, even if npm says it tries again', async () => {
    const retries = `setInterval(() => console.error('npm http fetch GET https://registry.npmjs.org/appium attempt 1 failed with ETIMEDOUT'), 20)`
    expect(await setUpAppium(await options(retries, { stallMs: 400 }))).toEqual({
      error: 'stalled'
    })
  })

  it('needs Node.js with npm, and free space', async () => {
    expect(await setUpAppium(await options(null))).toEqual({ error: 'noNode' })
    const old = await options(GOOD)
    old.tools.run = async (): Promise<string> => 'v18.0.0'
    expect(await setUpAppium(old)).toEqual({ error: 'noNode' })
    expect(await setUpAppium(await options(GOOD, { freeBytes: async () => 1e8 }))).toEqual({
      error: 'diskFull'
    })
    const windows = await options(GOOD)
    windows.tools.platform = 'win32'
    expect(await setUpAppium(windows)).toEqual({ error: 'unsupported' })
    expect(leftovers()).toEqual([])
  })

  it('clears what an interrupted setup left behind', async () => {
    await mkdir(join(data, 'appium-setup'))
    await writeFile(join(data, 'appium-setup', 'half'), '')
    expect(await setUpAppium(await options(GOOD))).toEqual({ ok: true })
    expect(existsSync(join(data, 'appium', 'half'))).toBe(false)
  })
})
