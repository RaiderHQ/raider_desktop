// Finds the programs mobile testing needs. The app can be started from Finder, so the
// terminal's PATH is not enough: fix-path repairs it at startup (as for Ruby), and the usual
// install folders are looked in as well. Nothing here comes from a project or the renderer.

import { execFile, spawn } from 'child_process'
import { constants } from 'fs'
import { access, readdir, readFile, realpath } from 'fs/promises'
import { homedir } from 'os'
import { delimiter, dirname, isAbsolute, join } from 'path'
import type { MobileOs } from '@shared/types/mobile'

export interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}

/** Runs a program with its arguments as they are (no shell) and gives its stdout */
export type RunTool = (file: string, args: string[], options?: RunOptions) => Promise<string>

export interface DeviceTools {
  run: RunTool
  env: NodeJS.ProcessEnv
  home: string
  platform: NodeJS.Platform
}

const runTool: RunTool = (file, args, { signal, timeoutMs = 30_000, env } = {}) =>
  new Promise((resolve, reject) => {
    // The first simctl call after a restart starts Apple's simulator service, which is slow
    const options = { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal, env }
    execFile(file, args, options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })

// What a shell profile can set about the tools below. fix-path takes only PATH from there.
const SHELL_VARIABLES = [
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'ANDROID_USER_HOME',
  'ANDROID_AVD_HOME',
  'JAVA_HOME',
  'APPIUM_HOME'
]

const MARKER = '_RAIDER_ENV_'

/**
 * Those variables from the user's login shell, which an app started from Finder doesn't get.
 * A profile can wait for an answer, hang, or leave a program behind that keeps the output open:
 * the shell gets no input, and after `timeoutMs` it is killed and this goes on without it.
 */
export function readShellVariables(
  shell = process.env.SHELL || '/bin/zsh',
  timeoutMs = 10_000
): Promise<NodeJS.ProcessEnv> {
  return new Promise((resolve) => {
    // Between markers, since a profile can print text of its own
    const command = `echo ${MARKER}; /usr/bin/env; echo ${MARKER}`
    const child = spawn(shell, ['-ilc', command], {
      stdio: ['ignore', 'pipe', 'ignore'],
      // Its own group, so that what the profile started can be ended with it
      detached: true
    })
    let output = ''
    const finish = (): void => {
      clearTimeout(timer)
      child.stdout.destroy()
      child.unref()
      resolve(pickVariables(output.split(MARKER)[1] ?? ''))
    }
    const timer = setTimeout(() => {
      try {
        // Interactive shells ignore SIGTERM
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        child.kill('SIGKILL')
      }
      finish()
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output += chunk
      if (output.split(MARKER).length > 2) finish()
    })
    child.on('error', finish)
    child.on('exit', () => setTimeout(finish, 100))
  })
}

function pickVariables(text: string): NodeJS.ProcessEnv {
  const lines = text.split('\n')
  return Object.fromEntries(
    SHELL_VARIABLES.flatMap((name) => {
      const line = lines.find((entry) => entry.startsWith(`${name}=`))
      return line ? [[name, line.slice(name.length + 1).trim()]] : []
    })
  )
}

let shellVariables: Promise<NodeJS.ProcessEnv> | null = null

/** This computer's programs and environment, with anything given put in their place */
export async function deviceTools(overrides: Partial<DeviceTools> = {}): Promise<DeviceTools> {
  const run = overrides.run ?? runTool
  let env = overrides.env
  if (!env) {
    const fromShell = process.platform !== 'win32' && !testTools()
    shellVariables ??= fromShell ? readShellVariables() : Promise.resolve({})
    env = { ...(await shellVariables), ...process.env }
  }
  return {
    run,
    env,
    home: overrides.home ?? homedir(),
    platform: overrides.platform ?? process.platform
  }
}

/**
 * Stand-ins for the programs below, for the end-to-end tests. Only when Electron was started on
 * the built files (never in a packaged app) and in test mode.
 */
const testTools = (): string | null =>
  process.defaultApp && process.env.NODE_ENV === 'test'
    ? (process.env.RAIDER_TEST_TOOLS ?? null)
    : null

/** One of Apple's own programs, by its full path so that nothing in PATH can stand in for it */
export const systemProgram = (name: string): string => join(testTools() ?? '/usr/bin', name)

type Place = Pick<DeviceTools, 'env' | 'home'>

const exists = (path: string, mode = constants.F_OK): Promise<boolean> =>
  access(path, mode).then(
    () => true,
    () => false
  )

const byVersion = (a: string, b: string): number => b.localeCompare(a, 'en', { numeric: true })

/**
 * The folders programs are looked for in: PATH, then where Homebrew and the Node version
 * managers put them. Relative PATH entries would mean the current folder, so they are left out.
 */
export async function programFolders({ env, home }: Place): Promise<string[]> {
  const stubs = testTools()
  if (stubs) return [stubs]
  const nvm = join(home, '.nvm', 'versions', 'node')
  const nvmVersions = (await readdir(nvm).catch(() => [])).sort(byVersion)
  const folders = [
    ...(env.PATH ?? '').split(delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.volta', 'bin'),
    join(home, '.asdf', 'shims'),
    ...nvmVersions.map((version) => join(nvm, version, 'bin'))
  ]
  const own = join('node_modules', '.bin')
  return [...new Set(folders)].filter((folder) => isAbsolute(folder) && !folder.endsWith(own))
}

/** What Appium 3.9.1 and its drivers ask for: ^20.19.0 || ^22.12.0 || >=24.0.0 */
export function nodeIsUsable(version: string): boolean {
  const match = version.trim().match(/^v(\d+)\.(\d+)\.\d+$/)
  if (!match) return false
  const [major, minor] = [Number(match[1]), Number(match[2])]
  return major >= 24 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19)
}

/** The first Node.js Appium can run on, or null */
export async function findNode(tools: DeviceTools): Promise<string | null> {
  for (const folder of await programFolders(tools)) {
    const node = join(folder, tools.platform === 'win32' ? 'node.exe' : 'node')
    if (!(await exists(node, constants.X_OK))) continue
    const version = await tools.run(node, ['--version'], { timeoutMs: 10_000 }).catch(() => '')
    if (nodeIsUsable(version)) return node
  }
  return null
}

export const DRIVERS: Record<MobileOs, string> = {
  ios: 'appium-xcuitest-driver',
  android: 'appium-uiautomator2-driver'
}

export interface AppiumInstall {
  /** The script Node.js runs */
  main: string
  /** APPIUM_HOME: where its drivers are */
  home: string
}

async function readPackage(path: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf-8'))
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** An Appium's main script, from its package folder; null for one before 2, which had no drivers */
async function appiumMain(folder: string): Promise<string | null> {
  const info = await readPackage(join(folder, 'package.json'))
  if (info?.name !== 'appium' || typeof info.version !== 'string') return null
  if (!(Number.parseInt(info.version, 10) >= 2)) return null
  const bin = (info.bin as Record<string, unknown> | undefined)?.appium
  return typeof bin === 'string' ? join(folder, bin) : null
}

/** The Appium the user installed: the `appium` program is a link into its package folder */
async function appiumOnComputer(place: Place): Promise<AppiumInstall | null> {
  const home =
    place.env.APPIUM_HOME && isAbsolute(place.env.APPIUM_HOME)
      ? place.env.APPIUM_HOME
      : join(place.home, '.appium')
  for (const folder of await programFolders(place)) {
    let at = await realpath(join(folder, 'appium')).catch(() => null)
    // A few folders up at most: <package>/index.js or <package>/build/lib/main.js
    for (let up = 0; at && up < 4; up++) {
      at = dirname(at)
      const main = await appiumMain(at)
      if (main) return { main, home }
    }
  }
  return null
}

/** The Appium that Set up Appium put in `folder`: one npm project that holds the drivers too */
async function appiumInFolder(folder: string): Promise<AppiumInstall | null> {
  const main = await appiumMain(join(folder, 'node_modules', 'appium'))
  return main ? { main, home: folder } : null
}

export const hasDriver = ({ home }: AppiumInstall, os: MobileOs): Promise<boolean> =>
  exists(join(home, 'node_modules', DRIVERS[os], 'package.json'))

/**
 * The Appium to use for a platform. The app's own versions are tested together, so it goes
 * first; an install without the platform's driver is only given when none has it.
 */
export async function findAppium(
  place: Place,
  ownFolder: string,
  os: MobileOs
): Promise<{ install: AppiumInstall; hasDriver: boolean } | null> {
  const found = [await appiumInFolder(ownFolder), await appiumOnComputer(place)].filter(
    (install) => install !== null
  )
  for (const install of found) if (await hasDriver(install, os)) return { install, hasDriver: true }
  return found.length > 0 ? { install: found[0], hasDriver: false } : null
}

export interface AndroidSdk {
  root: string
  adb: string | null
  emulator: string | null
}

/** The Android tools, or null when there are none */
export async function findAndroidSdk({ env, home }: Place): Promise<AndroidSdk | null> {
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, join(home, 'Library', 'Android', 'sdk')]
  for (const root of roots) {
    if (!root || !isAbsolute(root)) continue
    const program = async (path: string): Promise<string | null> =>
      (await exists(path, constants.X_OK)) ? path : null
    const adb = await program(join(root, 'platform-tools', 'adb'))
    const emulator = await program(join(root, 'emulator', 'emulator'))
    if (adb || emulator) return { root, adb, emulator }
  }
  return null
}

/** The folder of a Java, for JAVA_HOME, or null. macOS's /usr/bin/java is only a stand-in. */
export async function findJavaHome({
  env,
  home,
  platform,
  run
}: DeviceTools): Promise<string | null> {
  const bundled = join('Contents', 'Home')
  const homebrew = ['/opt/homebrew/opt', '/usr/local/opt'].flatMap((folder) =>
    ['openjdk@21', 'openjdk@17', 'openjdk'].map((name) =>
      join(folder, name, 'libexec', 'openjdk.jdk', bundled)
    )
  )
  const studio = ['/Applications', join(home, 'Applications')].map((folder) =>
    join(folder, 'Android Studio.app', 'Contents', 'jbr', bundled)
  )
  const system =
    platform === 'darwin'
      ? (
          await run(join(testTools() ?? '/usr/libexec', 'java_home'), [], {
            timeoutMs: 10_000
          }).catch(() => '')
        ).trim()
      : ''
  for (const folder of [env.JAVA_HOME, system, ...homebrew, ...studio]) {
    if (folder && isAbsolute(folder) && (await exists(join(folder, 'bin', 'java')))) return folder
  }
  return null
}

/** Whether Xcode can be used. xcrun without it opens an install dialog, so it isn't asked. */
export async function xcodeProblem({
  platform,
  run
}: Pick<DeviceTools, 'platform' | 'run'>): Promise<'macOnly' | 'missing' | 'notFinished' | null> {
  if (platform !== 'darwin') return 'macOnly'
  const folder = (await run(systemProgram('xcode-select'), ['-p']).catch(() => '')).trim()
  // Apple's command line tools alone have no simulators
  if (folder === '' || folder.endsWith('/CommandLineTools')) return 'missing'
  // Fails until the license is accepted and the first launch is done
  return run(systemProgram('xcodebuild'), ['-version']).then(
    () => null,
    () => 'notFinished' as const
  )
}

/** The environment Appium gets: the app's own, its drivers' folder and the Android tools */
export async function appiumEnv(
  tools: DeviceTools,
  node: string,
  home: string
): Promise<NodeJS.ProcessEnv> {
  const [sdk, java] = await Promise.all([findAndroidSdk(tools), findJavaHome(tools)])
  const env: NodeJS.ProcessEnv = {
    ...tools.env,
    PATH: [dirname(node), ...(await programFolders(tools))].join(delimiter),
    APPIUM_HOME: home,
    ...(sdk ? { ANDROID_HOME: sdk.root } : {}),
    ...(java ? { JAVA_HOME: java } : {})
  }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}
