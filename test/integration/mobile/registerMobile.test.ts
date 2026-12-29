// @vitest-environment node
import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMain } from 'electron'

const app = vi.hoisted(() => ({ listeners: [] as Array<() => void> }))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  app: {
    getPath: (): string => '/data',
    on: (_name: string, listener: () => void): number => app.listeners.push(listener)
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
vi.mock('../../../src/main/handlers/mobile/devices', () => ({
  listMobileDevicesHandler: vi.fn(async (os: unknown) => [os])
}))

import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import { stopAppiumOnQuit } from '../../../src/main/handlers/mobile/appiumServer'
import { cancelPrepare } from '../../../src/main/handlers/mobile/ensureReady'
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

  it('stops getting a phone ready when the project changes', async () => {
    await setActiveProject(null)
    expect(cancelPrepare).toHaveBeenCalledTimes(1)
  })

  it('stops everything it started when the app quits', () => {
    app.listeners.forEach((listener) => listener())
    for (const stop of [cancelPrepare, killSetupOnQuit, stopAppiumOnQuit]) {
      expect(stop).toHaveBeenCalledTimes(1)
    }
  })
})
