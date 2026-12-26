import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import yaml from 'js-yaml'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const mockSafeExec = vi.hoisted(() => vi.fn())
const mockRefresh = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: { getPath: vi.fn() }, BrowserWindow: class {} }))
vi.mock('fix-path', () => ({ default: vi.fn() }))
vi.mock('../../src/main/utils/safeExec', () => ({ safeExec: mockSafeExec }))
vi.mock('../../src/main/handlers/project/setActiveProject', () => ({
  refreshRecorderSettings: mockRefresh
}))
vi.mock('../../src/main/handlers/tests/migrateRecordedTests', () => ({
  migrateRecordedTests: vi.fn()
}))
vi.mock('../../src/main/handlers/tests/loadTests', () => ({ loadRecordedTests: vi.fn() }))

import updateTimeout from '../../src/main/handlers/config/updateTimeout'
import updateBrowserType from '../../src/main/handlers/config/updateBrowserType'
import updateRecordingSettings from '../../src/main/handlers/config/updateRecordingSettings'
import {
  readRecorderSettings,
  writeRecorderSettings
} from '../../src/main/handlers/config/projectSettings'
import { appState } from '../../src/main/handlers/appState'

const FIXTURE = `browser: chrome
timeout: 10
`

type Gate = { open: () => void; wait: Promise<void> }
const gate = (): Gate => {
  let open = (): void => undefined
  const wait = new Promise<void>((resolve) => (open = resolve))
  return { open, wait }
}

describe('config.yml write queue with gem-backed writers', () => {
  let dir: string
  const configPath = (): string => join(dir, 'config', 'config.yml')
  const config = async (): Promise<Record<string, unknown>> =>
    yaml.load(await readFile(configPath(), 'utf-8')) as Record<string, unknown>

  // Stands in for `raider u <key> <value>`: reads config.yml, waits on `hold`, writes it back
  let reads: string[]
  let holds: Gate[]
  const fakeGem = async (command: string): Promise<unknown> => {
    const [, key, value] = command.match(/raider u (\w+) (\S+)$/) ?? []
    reads.push(key)
    const text = await readFile(configPath(), 'utf-8')
    const hold = gate()
    holds.push(hold)
    await hold.wait
    const parsed = yaml.load(text) as Record<string, unknown>
    parsed[key] = /^\d+$/.test(value) ? Number(value) : value
    await writeFile(configPath(), yaml.dump(parsed))
    return { stdout: 'ok', stderr: '', exitCode: 0 }
  }

  const until = async (check: () => boolean): Promise<void> => {
    for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
    expect(check()).toBe(true)
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    mockRefresh.mockResolvedValue(undefined)
    reads = []
    holds = []
    mockSafeExec.mockImplementation(fakeGem)
    dir = await mkdtemp(join(tmpdir(), 'config-write-queue-'))
    await mkdir(join(dir, 'config'), { recursive: true })
    await writeFile(configPath(), FIXTURE)
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('runs a gem write and a direct write one after the other and keeps both', async () => {
    const gem = updateTimeout({} as never, dir, 30)
    await until(() => holds.length === 1)
    const direct = writeRecorderSettings(dir, { explicitWait: 7 })
    // The direct write waits for the gem to finish rather than writing in between
    await new Promise((r) => setTimeout(r, 20))
    expect(await config()).toEqual({ browser: 'chrome', timeout: 10 })
    holds[0].open()

    expect(await gem).toMatchObject({ success: true })
    await direct
    expect(await config()).toMatchObject({ timeout: 30, explicit_wait: 7 })
  })

  it('keeps both of two gem writes started together', async () => {
    const first = updateTimeout({} as never, dir, 30)
    const second = updateBrowserType({} as never, dir, 'firefox')
    await until(() => holds.length === 1)
    // The second gem run has not read the file while the first holds it
    await new Promise((r) => setTimeout(r, 20))
    expect(reads).toEqual(['timeout'])
    holds[0].open()
    await until(() => holds.length === 2)
    holds[1].open()

    expect(await first).toMatchObject({ success: true })
    expect(await second).toMatchObject({ success: true })
    expect(await config()).toMatchObject({ timeout: 30, browser: 'firefox' })
  })

  it('lets the next write through after a gem write that rejects', async () => {
    mockSafeExec.mockImplementationOnce(() => Promise.reject(new Error('spawn failed')))
    const failed = updateTimeout({} as never, dir, 30)
    const next = updateBrowserType({} as never, dir, 'firefox')
    const direct = writeRecorderSettings(dir, { implicitWait: 2 })

    expect(await failed).toEqual({ success: false, output: '', error: 'spawn failed' })
    await until(() => holds.length === 1)
    holds[0].open()
    expect(await next).toMatchObject({ success: true })
    await direct
    expect(await config()).toMatchObject({ timeout: 10, browser: 'firefox', implicit_wait: 2 })
  })

  it('lets the next write through after a gem write that exits non-zero', async () => {
    mockSafeExec.mockResolvedValueOnce({ stdout: '', stderr: 'bad timeout', exitCode: 1 })
    const failed = updateTimeout({} as never, dir, 30)
    const next = updateBrowserType({} as never, dir, 'firefox')

    expect(await failed).toEqual({ success: false, output: 'bad timeout', error: 'bad timeout' })
    await until(() => holds.length === 1)
    holds[0].open()
    expect(await next).toMatchObject({ success: true })
    expect(await config()).toMatchObject({ timeout: 10, browser: 'firefox' })
  })

  it('re-reads the settings after a gem write before a queued direct write runs', async () => {
    appState.projectPath = dir
    appState.layout = null
    // As refreshRecorderSettings: read config.yml, then set the active project's settings.
    // The read is held open so a direct write could land in between.
    const refreshRead = gate()
    const refreshHold = gate()
    mockRefresh.mockImplementation(async (projectPath: string) => {
      const settings = await readRecorderSettings(projectPath)
      refreshRead.open()
      await refreshHold.wait
      if (projectPath === appState.projectPath) appState.recorderSettings = settings
    })
    try {
      const gem = updateTimeout({} as never, dir, 30)
      await until(() => holds.length === 1)
      holds[0].open()
      await refreshRead.wait

      let directDone = false
      const direct = updateRecordingSettings({ explicitWait: 7 }).then((result) => {
        directDone = true
        return result
      })
      // The direct write waits for the re-read instead of landing under it
      await new Promise((r) => setTimeout(r, 20))
      expect(directDone).toBe(false)
      refreshHold.open()

      expect(await gem).toMatchObject({ success: true })
      expect(await direct).toEqual({ success: true })
      expect(appState.recorderSettings).toEqual(await readRecorderSettings(dir))
      expect(appState.recorderSettings.explicitWait).toBe(7)
    } finally {
      appState.projectPath = null
    }
  })

  it('does not re-read the settings after a gem write that fails', async () => {
    mockSafeExec.mockResolvedValueOnce({ stdout: '', stderr: 'bad timeout', exitCode: 1 })
    expect(await updateTimeout({} as never, dir, 30)).toMatchObject({ success: false })
    expect(mockRefresh).not.toHaveBeenCalled()
  })
})
