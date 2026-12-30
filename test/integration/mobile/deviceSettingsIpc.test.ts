import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  chmod,
  lstat,
  stat,
  symlink
} from 'fs/promises'
import { readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ BrowserWindow: class {}, app: { getPath: (): string => '/' } }))
vi.mock('../../../src/main/utils/safeExec', () => ({
  safeExec: vi.fn().mockResolvedValue({ stdout: '{"examples":[]}', stderr: '', exitCode: 0 })
}))

import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import {
  getDeviceSettingsHandler,
  saveDeviceSettingsHandler
} from '../../../src/main/handlers/mobile/deviceSettingsIpc'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '..', '..', 'fixtures', 'mobile', name), 'utf-8')

let project: string
const capsPath = (): string => join(project, 'config', 'capabilities.yml')
const configPath = (): string => join(project, 'config', 'config.yml')

async function openProject(caps: string | null, config?: string): Promise<void> {
  await mkdir(join(project, 'config'), { recursive: true })
  if (caps !== null) await writeFile(capsPath(), caps)
  if (config !== undefined) await writeFile(configPath(), config)
  await setActiveProject(project)
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'device-settings-'))
})

afterEach(async () => {
  await setActiveProject(null)
  await rm(project, { recursive: true, force: true })
})

describe('get-device-settings', () => {
  it('returns the top block under ios for an iOS project', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    expect(await getDeviceSettingsHandler(project)).toEqual({
      platform: 'ios',
      runOn: 'ios',
      ios: {
        deviceName: 'iPhone 15',
        platformVersion: '17.0',
        app: 'RaiderTestApp.app'
      },
      closesMessages: true
    })
  })

  it('returns the top block under android for an Android project', async () => {
    await openProject(fixture('android-3.11.capabilities.yml'))
    const result = await getDeviceSettingsHandler(project)
    expect(result).toMatchObject({
      platform: 'android',
      runOn: 'android',
      android: { deviceName: 'Pixel 8 API 34' }
    })
    expect(result).not.toHaveProperty('ios')
  })

  it('returns both blocks and runOn for a cross-platform project', async () => {
    await openProject(
      fixture('cross_platform-3.12.capabilities.yml'),
      'platform: :android\ntimeout: 10\n'
    )
    expect(await getDeviceSettingsHandler(project)).toMatchObject({
      platform: 'cross_platform',
      runOn: 'android',
      ios: { deviceName: 'iPhone 15' },
      android: { deviceName: 'Pixel 8 API 34' }
    })
  })

  it('says that runOn is not chosen without a config file', async () => {
    await openProject(fixture('cross_platform-3.12.capabilities.yml'))
    expect(await getDeviceSettingsHandler(project)).toMatchObject({ runOn: null })
  })

  it('returns an error for a missing capabilities file', async () => {
    await openProject(null)
    expect(await getDeviceSettingsHandler(project)).toHaveProperty('error')
  })

  it('returns an error when no platform can be detected', async () => {
    await openProject('browserstack:\n  platformName: iOS\n')
    expect(await getDeviceSettingsHandler(project)).toHaveProperty('error')
  })

  it('returns an error for a path that is not the active project', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    expect(await getDeviceSettingsHandler(join(project, '..'))).toHaveProperty('error')
    expect(await getDeviceSettingsHandler(42)).toHaveProperty('error')
  })

  it('returns an error when no project is open', async () => {
    await setActiveProject(null)
    expect(await getDeviceSettingsHandler(project)).toHaveProperty('error')
  })
})

describe("an iPhone's messages", () => {
  const keep = (): Promise<object> => saveDeviceSettingsHandler(project, { keepsMessages: true })

  it.each(['ios-3.11', 'ios-3.12', 'ios-4.3', 'cross_platform-4.3'])(
    'stay open once asked for in %s, and nothing else changes',
    async (name) => {
      const caps = fixture(`${name}.capabilities.yml`)
      await openProject(caps)
      expect(await getDeviceSettingsHandler(project)).toMatchObject({ closesMessages: true })
      expect(await keep()).toEqual({ ok: true })
      expect(await readFile(capsPath(), 'utf-8')).toBe(
        caps.replace('autoDismissAlerts: true', 'autoDismissAlerts: false')
      )
      expect(await getDeviceSettingsHandler(project)).not.toHaveProperty('closesMessages')
    }
  )

  it('keeps a comment and Windows line ends', async () => {
    const line = 'platformName: iOS\r\nappium:options:\r\n  autoDismissAlerts: true  # why\r\n'
    await openProject(line)
    expect(await keep()).toEqual({ ok: true })
    expect(await readFile(capsPath(), 'utf-8')).toBe(line.replace('true', 'false'))
  })

  it('are no matter on Android, or without the setting, or for another value', async () => {
    const android = fixture('android-4.3.capabilities.yml')
    const without = fixture('ios-4.3.capabilities.yml').replace(/.*autoDismiss.*\n/, '')
    for (const caps of [android, without]) {
      await openProject(caps)
      expect(await getDeviceSettingsHandler(project)).not.toHaveProperty('closesMessages')
      expect(await keep()).toHaveProperty('error')
      expect(await readFile(capsPath(), 'utf-8')).toBe(caps)
    }
    await openProject(fixture('ios-4.3.capabilities.yml'))
    expect(await saveDeviceSettingsHandler(project, { keepsMessages: 'no' })).toHaveProperty(
      'error'
    )
  })
})

describe('save-device-settings', () => {
  it('writes a device edit through to disk and leaves no temp file', async () => {
    const original = fixture('ios-3.12.capabilities.yml')
    await openProject(original)
    const result = await saveDeviceSettingsHandler(project, {
      block: 'top',
      edit: { deviceName: 'iPhone 16' }
    })
    expect(result).toEqual({ ok: true })
    const written = await readFile(capsPath(), 'utf-8')
    expect(written).toBe(original.replace('deviceName: iPhone 15', "deviceName: 'iPhone 16'"))
    expect(await readdir(join(project, 'config'))).toEqual(['capabilities.yml'])
  })

  it('edits one block of a cross-platform project', async () => {
    await openProject(fixture('cross_platform-3.11.capabilities.yml'))
    expect(
      await saveDeviceSettingsHandler(project, { block: 'android', edit: { app: 'b.apk' } })
    ).toEqual({ ok: true })
    expect(await getDeviceSettingsHandler(project)).toMatchObject({
      android: { app: 'b.apk' },
      ios: { app: 'RaiderTestApp.app' }
    })
  })

  it('writes runOn for a cross-platform project, creating config.yml if needed', async () => {
    await openProject(fixture('cross_platform-3.12.capabilities.yml'))
    expect(await saveDeviceSettingsHandler(project, { runOn: 'android' })).toEqual({ ok: true })
    expect(await readFile(configPath(), 'utf-8')).toBe('platform: android\n')
  })

  it('keeps both edits when saves overlap', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    const results = await Promise.all([
      saveDeviceSettingsHandler(project, { block: 'top', edit: { deviceName: 'One' } }),
      saveDeviceSettingsHandler(project, { block: 'top', edit: { app: 'two.app' } }),
      saveDeviceSettingsHandler(project, { block: 'top', edit: { platformVersion: '18' } })
    ])
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }])
    expect(await getDeviceSettingsHandler(project)).toMatchObject({
      ios: { deviceName: 'One', app: 'two.app', platformVersion: '18' }
    })
    expect(await readdir(join(project, 'config'))).toEqual(['capabilities.yml'])
  })

  it('keeps the file mode', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    await chmod(capsPath(), 0o640)
    await saveDeviceSettingsHandler(project, { block: 'top', edit: { app: 'x.app' } })
    expect((await stat(capsPath())).mode & 0o777).toBe(0o640)
  })

  it('writes through a symlinked file to its target', async () => {
    await openProject(null)
    const real = join(project, 'real.yml')
    await writeFile(real, fixture('ios-3.12.capabilities.yml'))
    await symlink(real, capsPath())
    expect(
      await saveDeviceSettingsHandler(project, { block: 'top', edit: { app: 'x.app' } })
    ).toEqual({ ok: true })
    expect((await lstat(capsPath())).isSymbolicLink()).toBe(true)
    expect(await readFile(real, 'utf-8')).toContain("app: 'x.app'")
  })

  it('refuses to write through a link that leaves the project', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'device-settings-out-'))
    try {
      await openProject(null)
      const target = join(outside, 'capabilities.yml')
      const original = fixture('ios-4.3.capabilities.yml')
      await writeFile(target, original)
      await symlink(target, capsPath())
      expect(
        await saveDeviceSettingsHandler(project, { block: 'top', edit: { app: 'x.app' } })
      ).toHaveProperty('error')
      expect(await readFile(target, 'utf-8')).toBe(original)
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('refuses a file that is not UTF-8 rather than rewriting its bytes', async () => {
    await openProject(fixture('ios-4.3.capabilities.yml'))
    const bytes = Buffer.concat([await readFile(capsPath()), Buffer.from('# caf\xe9\n', 'latin1')])
    await writeFile(capsPath(), bytes)
    expect(
      await saveDeviceSettingsHandler(project, { block: 'top', edit: { app: 'x.app' } })
    ).toHaveProperty('error')
    expect(await readFile(capsPath())).toEqual(bytes)
  })

  it('refuses runOn on a single-platform project', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    expect(await saveDeviceSettingsHandler(project, { runOn: 'android' })).toHaveProperty('error')
  })

  it('refuses a block that does not fit the project', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    expect(
      await saveDeviceSettingsHandler(project, { block: 'ios', edit: { app: 'x' } })
    ).toHaveProperty('error')
  })

  it('refuses a path outside the active project', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    const other = await mkdtemp(join(tmpdir(), 'device-settings-other-'))
    try {
      await mkdir(join(other, 'config'))
      await writeFile(
        join(other, 'config', 'capabilities.yml'),
        fixture('ios-3.12.capabilities.yml')
      )
      const result = await saveDeviceSettingsHandler(other, {
        block: 'top',
        edit: { app: 'x' }
      })
      expect(result).toHaveProperty('error')
      expect(await readFile(join(other, 'config', 'capabilities.yml'), 'utf-8')).toBe(
        fixture('ios-3.12.capabilities.yml')
      )
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })

  it('clears the version of a device that has none known', async () => {
    await openProject(fixture('ios-3.12.capabilities.yml'))
    const edit = { deviceName: 'Bare', platformVersion: '' }
    expect(await saveDeviceSettingsHandler(project, { block: 'top', edit })).toEqual({ ok: true })
    expect(await getDeviceSettingsHandler(project)).toMatchObject({ ios: edit })
  })

  it('refuses non-string values, unknown keys, bad shapes and newlines', async () => {
    const original = fixture('ios-3.12.capabilities.yml')
    await openProject(original)
    const bad: unknown[] = [
      { block: 'top', edit: { app: 5 } },
      { block: 'top', edit: { automationName: 'x' } },
      { block: 'top', edit: null },
      { block: 'top', edit: { app: 'a\nb' } },
      { block: 'top', edit: { app: ' ' } },
      { block: 'top', edit: { app: 'x'.repeat(1025) } },
      { block: 'top', edit: {} },
      { runOn: 'windows' },
      { block: 'nope', edit: { app: 'x' } },
      null,
      'text'
    ]
    for (const change of bad) {
      expect(await saveDeviceSettingsHandler(project, change)).toHaveProperty('error')
    }
    expect(await saveDeviceSettingsHandler(7, { runOn: 'ios' })).toHaveProperty('error')
    expect(await readFile(capsPath(), 'utf-8')).toBe(original)
  })
})
