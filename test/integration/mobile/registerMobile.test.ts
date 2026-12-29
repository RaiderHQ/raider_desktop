// @vitest-environment node
import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'

const app = vi.hoisted(() => ({ listeners: [] as Array<(event: object) => void>, quit: vi.fn() }))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  app: {
    getPath: (): string => '/data',
    quit: app.quit,
    on: (_name: string, listener: (event: object) => void): number => app.listeners.push(listener)
  }
}))
vi.mock('../../../src/main/handlers/mobile/ensureReady', () => ({
  cancelPrepare: vi.fn(),
  sendMobileEvent: vi.fn()
}))
vi.mock('../../../src/main/handlers/mobile/appiumServer', () => ({ stopAppiumOnQuit: vi.fn() }))
vi.mock('../../../src/main/handlers/mobile/setupAppium', () => ({
  cancelSetup: vi.fn(),
  killSetupOnQuit: vi.fn()
}))
vi.mock('../../../src/main/handlers/mobile/recorder/recorder', () => ({
  actOnPhone: vi.fn(async () => ({})),
  stopPhoneOnQuit: vi.fn(() => false),
  stopPhoneRecording: vi.fn()
}))
vi.mock('../../../src/main/handlers/mobile/devices', () => ({
  listMobileDevicesHandler: vi.fn(async (os: unknown) => [os])
}))

import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import { stopAppiumOnQuit } from '../../../src/main/handlers/mobile/appiumServer'
import { cancelPrepare } from '../../../src/main/handlers/mobile/ensureReady'
import {
  actOnPhone,
  stopPhoneOnQuit,
  stopPhoneRecording
} from '../../../src/main/handlers/mobile/recorder/recorder'
import { killSetupOnQuit } from '../../../src/main/handlers/mobile/setupAppium'
import { registerMobile } from '../../../src/main/handlers/mobile/registerMobile'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
registerMobile({
  handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
    handlers.set(channel, handler)
} as unknown as IpcMain)

beforeEach(() => vi.clearAllMocks())

describe('registerMobile', () => {
  it('answers for the devices on this computer', async () => {
    expect(await handlers.get('list-mobile-devices')?.(new EventEmitter(), 'ios')).toEqual(['ios'])
  })

  it('passes on what is done on the picture of a phone', async () => {
    await handlers.get('mobile-recording-action')?.({}, 2, { kind: 'back' })
    expect(actOnPhone).toHaveBeenCalledWith(2, { kind: 'back' })
  })

  it('stops getting a phone ready when the project changes', async () => {
    await setActiveProject(null)
    expect(cancelPrepare).toHaveBeenCalledTimes(1)
    expect(stopPhoneRecording).toHaveBeenCalledTimes(1)
  })

  it('stops everything it started when the app quits', () => {
    app.listeners.forEach((listener) => listener({}))
    for (const stop of [cancelPrepare, killSetupOnQuit, stopAppiumOnQuit]) {
      expect(stop).toHaveBeenCalledTimes(1)
    }
  })

  it('lets a recording end its session before Appium stops', () => {
    vi.mocked(stopPhoneOnQuit).mockReturnValueOnce(true)
    const preventDefault = vi.fn()
    app.listeners.forEach((listener) => listener({ preventDefault }))
    expect(preventDefault).toHaveBeenCalled()
    expect(stopAppiumOnQuit).not.toHaveBeenCalled()
    vi.mocked(stopPhoneOnQuit).mock.calls[0][0]()
    expect(app.quit).toHaveBeenCalled()
  })
})
