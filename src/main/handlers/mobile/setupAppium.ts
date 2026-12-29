// Set up Appium: installs fixed versions of Appium and the drivers a project needs into the
// app's own data folder, with npm. Nothing is installed globally and no package's own scripts
// run. Everything about what is installed is fixed here, down to the last package's address and
// checksum in locks/; the renderer only says "go".

import { spawn, type ChildProcess } from 'child_process'
import { constants } from 'fs'
import { access, mkdir, readFile, rename, rm, stat, statfs, writeFile } from 'fs/promises'
import { delimiter, dirname, join } from 'path'
import type {
  AppiumSetupError,
  AppiumSetupInfo,
  AppiumSetupResult,
  MobileOs
} from '@shared/types/mobile'
import { safeWarn } from '../../utils/safeLog'
import { stopAppium } from './appiumServer'
import { killTree, stopTree } from './childTree'
import { appiumFolder, downloadFolder, setupLock, stagingFolder } from './folders'
import {
  DRIVERS,
  findNode,
  hasDriver,
  programFolders,
  type AppiumInstall,
  type DeviceTools
} from './tools'

const REGISTRY = 'https://registry.npmjs.org/'
const APPIUM_VERSION = '3.9.1'
// Tested together with this Appium, which runs on more Node.js versions than Appium 4 does
const DRIVER_VERSIONS: Record<MobileOs, string> = { ios: '12.22.8', android: '8.7.3' }
// npm's package-lock.json for each set. To change a version: write a package.json with the new
// ones, run `npm install --package-lock-only --ignore-scripts` next to it, and copy the result.
const LOCKS: Record<string, () => Promise<{ default: string }>> = {
  ios: () => import('./locks/ios.json?raw'),
  android: () => import('./locks/android.json?raw'),
  'ios,android': () => import('./locks/both.json?raw')
}
// Measured once installed
const SIZE_MB: Record<string, number> = { ios: 160, android: 150, 'ios,android': 230 }
// The installed files, npm's downloads (up to 130 MB) and some room
const NEEDED_BYTES = 700 * 1024 * 1024
const STALL_MS = 4 * 60_000
const LOG_TAIL = 8000
// No setup takes this long: a lock this old was left behind
const LOCK_MS = 60 * 60_000

const PLATFORMS: MobileOs[] = ['ios', 'android']

export function setupInfo(needed: MobileOs[], userData: string): AppiumSetupInfo {
  const platforms = PLATFORMS.filter((os) => needed.includes(os))
  return {
    packages: [
      { name: 'appium', version: APPIUM_VERSION },
      ...platforms.map((os) => ({ name: DRIVERS[os], version: DRIVER_VERSIONS[os] }))
    ],
    source: new URL(REGISTRY).host,
    sizeMb: SIZE_MB[platforms.join(',')],
    folder: appiumFolder(userData),
    installing: isSettingUp()
  }
}

/** The app's own Appium keeps the drivers it has when another one is added */
export async function platformsToInstall(
  needed: MobileOs[],
  userData: string
): Promise<MobileOs[]> {
  const own: AppiumInstall = { main: '', home: appiumFolder(userData) }
  const has = await Promise.all(PLATFORMS.map((os) => hasDriver(own, os)))
  return PLATFORMS.filter((os, i) => has[i] || needed.includes(os))
}

// Node.js gives up on an address after 250 ms, which slower networks need just to connect
const CONNECT_OPTION = '--network-family-autoselection-attempt-timeout'
export const withConnectTime = (options = ''): string =>
  options.includes(CONNECT_OPTION) ? options : `${options} ${CONNECT_OPTION}=5000`.trim()

export interface SetupOptions {
  tools: DeviceTools
  needed: MobileOs[]
  userData: string
  /** How many packages have been downloaded so far */
  onProgress: (packages: number) => void
  stallMs?: number
  freeBytes?: (folder: string) => Promise<number>
}

interface Setup {
  cancelled: boolean
  child: ChildProcess | null
}

let current: Setup | null = null

export const isSettingUp = (): boolean => current !== null

const freeSpace = async (folder: string): Promise<number> => {
  const { bavail, bsize } = await statfs(folder)
  return bavail * bsize
}

function reasonFor(log: string): AppiumSetupError {
  if (/\bENOSPC\b/.test(log)) return 'diskFull'
  if (/\b(ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH)\b/.test(log)) {
    return 'offline'
  }
  return 'failed'
}

/** Runs npm in the staging folder; null when it went well */
function runNpm(
  setup: Setup,
  npm: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  { onProgress, stallMs = STALL_MS }: SetupOptions
): Promise<AppiumSetupError | null> {
  return new Promise((resolve) => {
    const child = spawn(npm, args, {
      cwd,
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: true
    })
    setup.child = child
    let stalled = false
    let packages = 0
    let log = ''
    let partial = ''
    const onStall = (): void => {
      stalled = true
      void stopTree(child)
    }
    let timer = setTimeout(onStall, stallMs)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      log = (log + chunk).slice(-LOG_TAIL)
      const lines = (partial + chunk).split('\n')
      partial = lines.pop() ?? ''
      // Only answers count as progress: npm also writes a line for each try that failed
      const answers = lines.filter((line) => /\bfetch GET (200|304) /.test(line))
      if (answers.length === 0) return
      clearTimeout(timer)
      timer = setTimeout(onStall, stallMs)
      const downloaded = answers.filter((line) => /\.tgz\b/.test(line)).length
      packages += downloaded
      if (downloaded > 0) onProgress(packages)
    })
    let done = false
    const finish = (error: AppiumSetupError | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      setup.child = null
      if (error) safeWarn('Setting up Appium failed:', error, log)
      resolve(error)
    }
    child.on('error', () => finish('failed'))
    child.on('close', (code) => {
      if (stalled) finish('stalled')
      else finish(code === 0 ? null : reasonFor(log))
    })
  })
}

/** npm's settings that a user's own .npmrc could have, each of which would change what it does */
const NPM_OPTIONS = [
  '--global=false',
  `--registry=${REGISTRY}`,
  // Else npm takes another registry's address for the lock's own ones
  '--replace-registry-host=never',
  '--ignore-scripts',
  '--dry-run=false',
  '--package-lock=true',
  '--install-strategy=hoisted',
  '--legacy-peer-deps=false',
  '--include=prod',
  '--include=peer',
  '--include=optional',
  '--no-audit',
  '--no-fund',
  '--no-update-notifier',
  '--color=false',
  '--loglevel=http'
]

/** Whether npm really installed what it was asked for */
async function isComplete(folder: string, packages: AppiumSetupInfo['packages']): Promise<boolean> {
  const versions = await Promise.all(
    packages.map(async ({ name }) => {
      const file = join(folder, 'node_modules', name, 'package.json')
      return (JSON.parse(await readFile(file, 'utf-8')) as { version?: unknown }).version
    })
  ).catch(() => [])
  return packages.every(({ version }, i) => versions[i] === version)
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** False when another copy of the app is setting up Appium in the same folder */
async function takeLock(path: string): Promise<boolean> {
  try {
    const { mtimeMs } = await stat(path)
    const pid = Number(await readFile(path, 'utf-8'))
    if (pid > 0 && isRunning(pid) && Date.now() - mtimeMs < LOCK_MS) return false
    await rm(path, { force: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  // Refused when the other copy was faster
  return writeFile(path, String(process.pid), { flag: 'wx' }).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') return false
      throw error
    }
  )
}

async function install(setup: Setup, options: SetupOptions): Promise<AppiumSetupError | null> {
  const { tools, needed, userData, freeBytes = freeSpace } = options
  // npm is a .cmd file on Windows, which can't be started without a shell
  if (tools.platform === 'win32') return 'unsupported'
  const node = await findNode(tools)
  const npm = node && join(dirname(node), 'npm')
  if (!npm || (await access(npm, constants.X_OK).catch(() => 'missing')) === 'missing') {
    return 'noNode'
  }
  if ((await freeBytes(userData)) < NEEDED_BYTES) return 'diskFull'
  // Replaced below; the next run starts the new one
  await stopAppium()
  if (setup.cancelled) return 'cancelled'

  const target = appiumFolder(userData)
  const staging = stagingFolder(userData)
  const platforms = await platformsToInstall(needed, userData)
  const { packages } = setupInfo(platforms, userData)
  const lock = (await LOCKS[platforms.join(',')]()).default
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true, mode: 0o700 })
  const dependencies = Object.fromEntries(packages.map(({ name, version }) => [name, version]))
  await writeFile(
    join(staging, 'package.json'),
    JSON.stringify({ name: 'raider-appium', private: true, dependencies })
  )
  await writeFile(join(staging, 'package-lock.json'), lock)
  const args = ['ci', `--prefix=${staging}`, ...NPM_OPTIONS, `--cache=${downloadFolder(userData)}`]
  const env: NodeJS.ProcessEnv = {
    ...tools.env,
    // npm starts with `env node`, which has to be the Node.js that was checked
    PATH: [dirname(node), ...(await programFolders(tools))].join(delimiter),
    NODE_OPTIONS: withConnectTime(tools.env.NODE_OPTIONS),
    APPIUM_HOME: staging,
    APPIUM_SKIP_CHROMEDRIVER_INSTALL: '1'
  }
  delete env.ELECTRON_RUN_AS_NODE
  if (setup.cancelled) return 'cancelled'
  const failed = await runNpm(setup, npm, args, staging, env, options)
  if (setup.cancelled) return 'cancelled'
  if (failed) return failed
  if (!(await isComplete(staging, packages))) {
    safeWarn('Setting up Appium failed: npm left something out')
    return 'failed'
  }
  await rm(target, { recursive: true, force: true })
  await rename(staging, target)
  return null
}

/** Installs; the Appium that was there stays until the new one is complete */
export async function setUpAppium(options: SetupOptions): Promise<AppiumSetupResult> {
  if (current) return { error: 'busy' }
  const setup: Setup = { cancelled: false, child: null }
  current = setup
  const lock = setupLock(options.userData)
  try {
    // The other copy's files must stay as they are
    if (!(await takeLock(lock))) {
      current = null
      return { error: 'busy' }
    }
  } catch (caught) {
    current = null
    safeWarn('Setting up Appium failed:', caught)
    return { error: 'failed' }
  }
  let error: AppiumSetupError | null = 'failed'
  try {
    error = await install(setup, options)
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === 'ENOSPC') error = 'diskFull'
    safeWarn('Setting up Appium failed:', caught)
  }
  try {
    const { userData } = options
    await rm(stagingFolder(userData), { recursive: true, force: true })
    // After a failure the downloads stay, for the next try
    if (!error || error === 'cancelled' || error === 'diskFull') {
      await rm(downloadFolder(userData), { recursive: true, force: true })
    }
  } catch (caught) {
    safeWarn('Cleaning up after setting up Appium failed:', caught)
  } finally {
    await rm(lock, { force: true }).catch(() => undefined)
    current = null
  }
  return error ? { error } : { ok: true }
}

export function cancelSetup(): void {
  if (!current) return
  current.cancelled = true
  if (current.child) void stopTree(current.child)
}

/** For quitting: ends npm at once. What it left behind is cleared by the next setup. */
export function killSetupOnQuit(): void {
  if (!current) return
  current.cancelled = true
  if (current.child) killTree(current.child)
}
