/* eslint-disable @typescript-eslint/explicit-function-return-type */
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileCheck, MobileEvent } from '@shared/types/mobile'

vi.mock('electron', () => ({ app: { getPath: (): string => '/data' } }))

import type { MobileFindings } from '../../../src/main/handlers/mobile/checkMobileReady'
import {
  cancelPrepare,
  ensureReady,
  type PrepareDeps
} from '../../../src/main/handlers/mobile/ensureReady'

const phone = { os: 'ios' as const, id: 'U1', name: 'iPhone 17', version: '26.0' }
const install = { main: '/a/index.js', home: '/a' }
const missing: MobileCheck[] = [{ id: 'java', ok: false, detail: '', problem: 'missing' }]

let events: MobileEvent[]
let found: MobileFindings
let deps: PrepareDeps

beforeEach(() => {
  events = []
  found = {
    project: '/p',
    os: 'ios',
    fields: { deviceName: 'iPhone 17', platformVersion: '26.0', app: 'a.app' },
    appiumAnswers: false,
    portTaken: false,
    node: '/n/node',
    install,
    hasDriver: true,
    devices: [phone],
    device: phone,
    tools: { run: vi.fn(), env: {}, home: '/', platform: 'darwin' }
  }
  deps = {
    inspect: vi.fn(async () => ({ ready: true, checks: [], found })),
    startAppium: vi.fn(async () => true),
    waitForOldServer: vi.fn(async () => {}),
    startDevice: vi.fn(async () => 'ready' as const),
    isSettingUp: () => false,
    serverFolder: () => '/data/server',
    send: (event) => events.push(event)
  }
})

describe('ensureReady', () => {
  it('starts Appium, then the device, and tells about it', async () => {
    deps.startDevice = vi.fn(async (_device, { onStep }) => {
      onStep('waitingForDevice')
      return 'ready' as const
    })
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true })
    expect(deps.startAppium).toHaveBeenCalledWith(
      expect.objectContaining({ node: '/n/node', install, folder: '/data/server' })
    )
    expect(deps.startDevice).toHaveBeenCalledWith(phone, expect.anything())
    expect(events).toEqual([
      { type: 'prepare', step: 'checking', device: '' },
      { type: 'prepare', step: 'startingAppium', device: '' },
      { type: 'prepare', step: 'waitingForDevice', device: 'iPhone 17' },
      { type: 'prepared' }
    ])
  })

  it('starts nothing when something is missing', async () => {
    deps.inspect = vi.fn(async () => ({ ready: false, checks: missing, found }))
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: false, checks: missing })
    expect(deps.startAppium).not.toHaveBeenCalled()
    expect(deps.startDevice).not.toHaveBeenCalled()
  })

  it("uses the user's own Appium, and nothing at all without findings", async () => {
    found.appiumAnswers = true
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true })
    expect(deps.startAppium).not.toHaveBeenCalled()
    deps.startDevice = vi.fn()
    deps.inspect = vi.fn(async () => ({ ready: true, checks: [], found: null }))
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true })
    expect(deps.startDevice).not.toHaveBeenCalled()
  })

  it('says what could not be started', async () => {
    deps.startDevice = vi.fn(async () => 'deviceTimeout' as const)
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: false, error: 'deviceTimeout' })
    deps.startAppium = vi.fn(async () => false)
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: false, error: 'appiumFailed' })
  })

  it('does not go on during a setup, which replaces Appium, not even with Run anyway', async () => {
    const settingUp = { ready: false, error: 'settingUp' }
    deps.isSettingUp = (): boolean => true
    expect(await ensureReady('/p', {}, deps)).toEqual(settingUp)
    expect(await ensureReady('/p', { skip: true }, deps)).toEqual(settingUp)
    expect(deps.inspect).not.toHaveBeenCalled()
    // One that began during the checks
    deps.isSettingUp = (): boolean => vi.mocked(deps.inspect).mock.calls.length > 0
    expect(await ensureReady('/p', {}, deps)).toEqual(settingUp)
    expect(deps.startAppium).not.toHaveBeenCalled()
  })

  it('run anyway starts what it can and goes on', async () => {
    found = { ...found, hasDriver: false }
    deps.inspect = vi.fn(async () => ({ ready: false, checks: missing, found }))
    deps.startDevice = vi.fn(async () => 'deviceFailed' as const)
    expect(await ensureReady('/p', { skip: true }, deps)).toEqual({ ready: true })
    expect(deps.startAppium).not.toHaveBeenCalled()
    expect(deps.startDevice).toHaveBeenCalled()
  })

  it('says which device it is, for Appium', async () => {
    deps.startDevice = vi.fn(async (_device, { onReady }) => {
      onReady?.('emulator-5554')
      return 'ready' as const
    })
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true, udid: 'emulator-5554' })
  })

  it('does one at a time', async () => {
    let running = 0
    let most = 0
    deps.startAppium = vi.fn(async () => {
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running--
      return true
    })
    await Promise.all([ensureReady('/p', {}, deps), ensureReady('/p', {}, deps)])
    expect(most).toBe(1)
  })

  it('can be cancelled, waiting ones too, and works again afterwards', async () => {
    deps.startDevice = vi.fn(
      (_device, { signal }) =>
        new Promise<never>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason))
        )
    )
    const both = [ensureReady('/p', {}, deps), ensureReady('/p', { skip: true }, deps)]
    await vi.waitFor(() => expect(deps.startDevice).toHaveBeenCalled())
    cancelPrepare()
    const cancelled = { ready: false, error: 'cancelled' }
    expect(await Promise.all(both)).toEqual([cancelled, cancelled])
    deps.startDevice = vi.fn(async () => 'ready' as const)
    expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true })
  })

  it('can be cancelled while the checks run', async () => {
    deps.inspect = vi.fn(() => new Promise<never>(() => {}))
    const pending = ensureReady('/p', {}, deps)
    await vi.waitFor(() => expect(deps.inspect).toHaveBeenCalled())
    cancelPrepare()
    expect(await pending).toEqual({ ready: false, error: 'cancelled' })
  })

  it('passes on that the project could not be checked', async () => {
    deps.inspect = vi.fn(async () => {
      throw new Error('EACCES')
    })
    await expect(ensureReady('/p', {}, deps)).rejects.toThrow('EACCES')
    expect(events.at(-1)).toEqual({ type: 'prepared' })
  })
})
