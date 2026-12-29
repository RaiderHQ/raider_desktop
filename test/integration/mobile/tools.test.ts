// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm, symlink } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  appiumEnv,
  findAppium,
  findJavaHome,
  findNode,
  nodeIsUsable,
  programFolders,
  readShellVariables,
  xcodeProblem
} from '../../../src/main/handlers/mobile/tools'
import { fakeTools, installed, program } from './fakePrograms'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'tools-'))
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe('programs', () => {
  it('looks in PATH and the usual folders, never relative to the current one', async () => {
    await mkdir(join(home, '.nvm', 'versions', 'node', 'v9.0.0'), { recursive: true })
    await mkdir(join(home, '.nvm', 'versions', 'node', 'v22.12.0'), { recursive: true })
    const PATH = ['/a', '.', '', 'node_modules/.bin', '/p/node_modules/.bin', '/a'].join(':')
    const folders = await programFolders({ env: { PATH }, home })
    expect(folders.slice(0, 2)).toEqual(['/a', '/opt/homebrew/bin'])
    expect(folders.slice(-2)).toEqual([
      join(home, '.nvm/versions/node/v22.12.0/bin'),
      join(home, '.nvm/versions/node/v9.0.0/bin')
    ])
    expect(folders.some((folder) => folder.includes('node_modules'))).toBe(false)
  })

  it.each([
    ['v20.18.9', false],
    ['v20.19.0', true],
    ['v21.9.0', false],
    ['v22.11.0', false],
    ['v22.12.0\n', true],
    ['v23.5.0', false],
    ['v25.1.0', true],
    ['', false]
  ])('Node.js %j can run Appium: %s', (version, usable) => {
    expect(nodeIsUsable(version)).toBe(usable)
  })

  it('passes over a Node.js that is too old', async () => {
    const old = await program(join(home, 'old', 'node'))
    const good = await program(join(home, 'new', 'node'))
    const run = vi.fn(async (file: string) => (file === old ? 'v18.0.0' : 'v24.1.0'))
    const env = { PATH: `${join(home, 'old')}:${join(home, 'new')}` }
    expect(await findNode(fakeTools(home, run, env))).toBe(good)
  })
})

describe('findAppium', () => {
  const own = (): string => join(home, 'data', 'appium')
  const find = (os: 'ios' | 'android'): ReturnType<typeof findAppium> =>
    findAppium({ env: { PATH: join(home, 'bin') }, home }, own(), os)

  // Homebrew's folder is always looked in too, so this computer's own Appium would be found
  const onComputer = async (version = '2.5.0'): Promise<string> => {
    const main = await installed(join(home, 'global'), 'appium', { version })
    await mkdir(join(home, 'bin'))
    await symlink(main, join(home, 'bin', 'appium'))
    return main
  }

  it("uses the computer's own Appium when it has the driver", async () => {
    await onComputer()
    expect(await find('ios')).toMatchObject({ hasDriver: false })
    await installed(join(home, '.appium'), 'appium-xcuitest-driver')
    const found = await find('ios')
    expect(found?.hasDriver).toBe(true)
    expect(found?.install.home).toBe(join(home, '.appium'))
    expect(found?.install.main).toMatch(/global\/node_modules\/appium\/index\.js$/)
    expect(await find('android')).toMatchObject({ hasDriver: false })
  })

  it("puts the app's own Appium first", async () => {
    await onComputer()
    await installed(join(home, '.appium'), 'appium-xcuitest-driver')
    const main = await installed(own(), 'appium')
    await installed(own(), 'appium-xcuitest-driver')
    expect(await find('ios')).toEqual({ install: { main, home: own() }, hasDriver: true })
  })

  it('leaves out an Appium 1, which has no separate drivers', async () => {
    await onComputer('1.22.3')
    expect((await find('ios'))?.install.main ?? '').not.toContain(home)
  })
})

describe('Java, Xcode and the environment', () => {
  it('finds Java in JAVA_HOME, then where macOS says', async () => {
    const stated = join(home, 'stated')
    const system = join(home, 'system')
    await program(join(system, 'bin', 'java'))
    const run = vi.fn(async () => `${system}\n`)
    const env = { JAVA_HOME: stated }
    expect(await findJavaHome(fakeTools(home, run, env))).toBe(system)
    await program(join(stated, 'bin', 'java'))
    expect(await findJavaHome(fakeTools(home, run, env))).toBe(stated)
  })

  it('tells what is wrong with Xcode without asking xcrun', async () => {
    const xcode = (folder: string, version = true): ReturnType<typeof xcodeProblem> =>
      xcodeProblem({
        platform: 'darwin',
        run: async (file) => {
          if (file === '/usr/bin/xcode-select') return folder
          if (file !== '/usr/bin/xcodebuild') throw new Error(`Not expected: ${file}`)
          if (!version) throw new Error('license')
          return 'Xcode 26.0'
        }
      })
    expect(await xcode('/Applications/Xcode.app/Contents/Developer\n')).toBeNull()
    expect(await xcode('/Library/Developer/CommandLineTools\n')).toBe('missing')
    expect(await xcode('')).toBe('missing')
    expect(await xcode('/Applications/Xcode.app/Contents/Developer', false)).toBe('notFinished')
    expect(await xcodeProblem({ platform: 'linux', run: vi.fn() })).toBe('macOnly')
  })

  it('gives Appium its drivers and the Android tools', async () => {
    const sdk = join(home, 'Library', 'Android', 'sdk')
    await program(join(sdk, 'platform-tools', 'adb'))
    await program(join(home, 'jdk', 'bin', 'java'))
    const tools = fakeTools(home, async () => '', {
      JAVA_HOME: join(home, 'jdk'),
      ELECTRON_RUN_AS_NODE: '1'
    })
    const env = await appiumEnv(tools, '/n/node', '/appium-home')
    expect(env).toMatchObject({
      APPIUM_HOME: '/appium-home',
      ANDROID_HOME: sdk,
      JAVA_HOME: join(home, 'jdk')
    })
    expect(env.PATH?.startsWith('/n:')).toBe(true)
    expect(env).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
  })

  it("takes only its own variables from the login shell, past the profile's own text", async () => {
    const run = vi.fn(
      async () =>
        'Welcome! JAVA_HOME=/no\n_RAIDER_ENV_\nANDROID_HOME=/sdk=1\nTOKEN=x\n_RAIDER_ENV_\nbye'
    )
    expect(await readShellVariables(run, '/bin/zsh')).toEqual({ ANDROID_HOME: '/sdk=1' })
    expect(run.mock.calls[0].slice(0, 1)).toEqual(['/bin/zsh'])
    expect(await readShellVariables(async () => Promise.reject(new Error('no')), 'x')).toEqual({})
  })
})
