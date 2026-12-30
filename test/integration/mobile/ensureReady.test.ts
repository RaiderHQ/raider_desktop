/* eslint-disable @typescript-eslint/explicit-function-return-type */
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MobileCheck, MobileEvent } from '@shared/types/mobile'

vi.mock('electron', () => ({ app: { getPath: (): string => '/data' } }))

import type { MobileFindings } from '../../../src/main/handlers/mobile/checkMobileReady'
import {
  cancelPrepare,
  checkFirst,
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
    runSystems: vi.fn(async () => ['ios' as const, 'android' as const]),
    deviceTools: vi.fn(async () => found.tools),
    namedDevice: vi.fn(async () => 'none' as const),
    otherAndroidsConnected: vi.fn(async () => []),
    isSettingUp: () => false,
    chosenIphone: vi.fn(async () => null),
    prepareIphone: vi.fn(),
    unprotectedIphone: vi.fn(async () => null),
    serverFolder: () => '/data/server',
    send: (event) => events.push(event)
  }
})

describe('ensureReady', () => {
  it('starts the device, then Appium, and tells about it', async () => {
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
      { type: 'prepare', step: 'waitingForDevice', device: 'iPhone 17' },
      { type: 'prepare', step: 'startingAppium', device: '' },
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
    deps.startDevice = vi.fn(async () => 'ready' as const)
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

  describe('on a real iPhone', () => {
    const iphone = { udid: 'I1', name: 'My iPhone', fresh: false }
    beforeEach(() => {
      found.iphone = iphone
      found.team = 'TEAM123456'
      deps.prepareIphone = vi.fn(async () => ({
        ready: true as const,
        udid: 'I1',
        iphone: true as const
      }))
    })

    it('leaves everything to its own preparation, and gives Appium the defaults', async () => {
      expect(await ensureReady('/p', { forRun: true }, deps)).toMatchObject({ iphone: true })
      expect(deps.startDevice).not.toHaveBeenCalled()
      const [, options] = vi.mocked(deps.prepareIphone).mock.calls[0]
      await options.startAppium({ 'appium:noReset': true })
      expect(deps.startAppium).toHaveBeenCalledWith(
        expect.objectContaining({ defaults: { 'appium:noReset': true } })
      )
    })

    it('does not let Run anyway past anything', async () => {
      const anyway = { forRun: true, skip: true }
      const stopped = { ready: false, checks: missing, iphone: true as const }
      deps.inspect = vi.fn(async () => ({ ...stopped, found }))
      expect(await ensureReady('/p', anyway, deps)).toEqual(stopped)
      // Not even known which system the project is for
      deps.inspect = vi.fn(async () => ({ ...stopped, found: null }))
      expect(await ensureReady('/p', anyway, deps)).toEqual(stopped)
      // An Appium of the user's, on a computer where Raider has none of its own
      Object.assign(found, { appiumAnswers: true, install: null })
      deps.inspect = vi.fn(async () => ({ ready: true, checks: [], found }))
      expect(await ensureReady('/p', anyway, deps)).toMatchObject({ reason: 'otherAppium' })
      deps.inspect = vi.fn(async () => {
        throw new Error('EACCES')
      })
      deps.chosenIphone = vi.fn(async () => iphone)
      await expect(ensureReady('/p', anyway, deps)).rejects.toThrow('EACCES')
      expect(deps.prepareIphone).not.toHaveBeenCalled()
      expect(deps.startAppium).not.toHaveBeenCalled()
    })

    it('is not for recordings yet', async () => {
      expect(await ensureReady('/p', {}, deps)).toEqual({ ready: false, error: 'iphoneRecording' })
    })

    it('stops for one that only the project names', async () => {
      delete found.iphone
      deps.unprotectedIphone = vi.fn(async () => ({
        reason: 'notChosen' as const,
        phone: 'My iPhone'
      }))
      const stopped = { reason: 'notChosen', iphone: { phone: 'My iPhone' } }
      for (const skip of [false, true]) {
        expect(await ensureReady('/p', { forRun: true, skip }, deps)).toMatchObject(stopped)
      }
      // Not even known what the project is for
      deps.inspect = vi.fn(async () => ({ ready: false, checks: [], found: null }))
      expect(await ensureReady('/p', { forRun: true, skip: true }, deps)).toMatchObject(stopped)
      expect(deps.startAppium).not.toHaveBeenCalled()
    })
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

  describe('before a run', () => {
    const run = { forRun: true }
    const anyway = { forRun: true, skip: true }
    const onlyDevice = (): unknown => vi.mocked(deps.startAppium).mock.calls[0]?.[0].onlyDevice

    beforeEach(() => {
      found = { ...found, os: 'android' }
      deps.inspect = vi.fn(async () => ({ ready: true, checks: [], found }))
      deps.startDevice = vi.fn(async (_device, { onReady }) => {
        onReady?.('emulator-5554')
        return 'ready' as const
      })
    })

    it('gives Appium the chosen Android device, whatever else is connected', async () => {
      deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
      expect(await ensureReady('/p', run, deps)).toMatchObject({ ready: true })
      expect(onlyDevice()).toBe('emulator-5554')
    })

    it('leaves a device that the project names alone', async () => {
      deps.namedDevice = vi.fn(async () => 'exact' as const)
      deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
      expect(await ensureReady('/p', run, deps)).toMatchObject({ ready: true })
      expect(deps.startAppium).toHaveBeenCalled()
      expect(onlyDevice()).toBeUndefined()
    })

    it("stops when another one is connected and it can't choose, not even with Run anyway", async () => {
      const other = { ready: false, error: 'otherPhone', devices: ['R58M'] }
      deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
      // An Appium the user started
      found.appiumAnswers = true
      expect(await ensureReady('/p', run, deps)).toEqual(other)
      expect(await ensureReady('/p', anyway, deps)).toEqual(other)
      expect(deps.otherAndroidsConnected).toHaveBeenCalledWith(
        found.tools,
        'emulator-5554',
        expect.anything()
      )
      found.appiumAnswers = false
      // An id without a value in the project's file
      deps.namedDevice = vi.fn(async () => 'blank' as const)
      expect(await ensureReady('/p', run, deps)).toEqual(other)
      // A device that isn't on this computer
      deps.namedDevice = vi.fn(async () => 'none' as const)
      found.device = null
      expect(await ensureReady('/p', anyway, deps)).toEqual(other)
      expect(deps.startAppium).not.toHaveBeenCalled()
    })

    it('stops when it cannot be found out what is connected, not even with Run anyway', async () => {
      const unknown = { ready: false, error: 'unknownPhones' }
      deps.otherAndroidsConnected = vi.fn(async () => null)
      expect(await ensureReady('/p', run, deps)).toMatchObject({ ready: true })
      found.appiumAnswers = true
      expect(await ensureReady('/p', run, deps)).toEqual(unknown)
      expect(await ensureReady('/p', anyway, deps)).toEqual(unknown)
    })

    it('looks again when Appium did not start: the tests can find another one', async () => {
      deps.startAppium = vi.fn(async () => false)
      expect(await ensureReady('/p', anyway, deps)).toMatchObject({ ready: true })
      deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
      expect(await ensureReady('/p', anyway, deps)).toMatchObject({ error: 'otherPhone' })
      expect(await ensureReady('/p', run, deps)).toEqual({ ready: false, error: 'appiumFailed' })
    })

    it('looks again too when a phone was connected while Appium did not start', async () => {
      deps.namedDevice = vi.fn(async () => 'blank' as const)
      const others: string[] = []
      deps.otherAndroidsConnected = vi.fn(async () => others)
      deps.startAppium = vi.fn(async () => {
        others.push('R58M')
        return false
      })
      expect(await ensureReady('/p', anyway, deps)).toMatchObject({ error: 'otherPhone' })
    })

    describe('with Run anyway, when it is not known what to run on', () => {
      const other = { ready: false, error: 'otherPhone', devices: ['R58M'] }
      const cases: Array<[string, () => void]> = [
        [
          'no system is chosen',
          (): void => {
            deps.inspect = vi.fn(async () => ({ ready: false, checks: missing, found: null }))
          }
        ],
        [
          'the checks fail',
          (): void => {
            deps.inspect = vi.fn().mockRejectedValue(new Error('EACCES'))
          }
        ],
        [
          'starting the device fails',
          (): void => {
            deps.startDevice = vi.fn().mockRejectedValue(new Error('EACCES'))
          }
        ]
      ]
      it.each(cases)('stops for a connected device (%s)', async (_when, breaks) => {
        breaks()
        expect(await ensureReady('/p', anyway, deps)).toEqual({ ready: true })
        deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
        expect(await ensureReady('/p', anyway, deps)).toEqual(other)
        deps.otherAndroidsConnected = vi.fn(async () => null)
        expect(await ensureReady('/p', anyway, deps)).toMatchObject({ error: 'unknownPhones' })
        // The project names one itself, or its tests aren't for Android
        deps.runSystems = vi.fn(async () => ['ios' as const])
        expect(await ensureReady('/p', anyway, deps)).toEqual({ ready: true })
        deps.namedDevice = vi.fn(async () => 'anyPhone' as const)
        expect(await ensureReady('/p', anyway, deps)).toMatchObject({ error: 'anyPhone' })
        deps.runSystems = vi.fn(async () => ['android' as const])
        deps.namedDevice = vi.fn(async () => 'exact' as const)
        expect(await ensureReady('/p', anyway, deps)).toEqual({ ready: true })
      })

      it('is no reason to go on without Run anyway, or when the settings cannot be read', async () => {
        deps.inspect = vi.fn().mockRejectedValue(new Error('EACCES'))
        await expect(ensureReady('/p', run, deps)).rejects.toThrow('EACCES')
        deps.runSystems = vi.fn().mockRejectedValue(new Error('Too large'))
        await expect(ensureReady('/p', anyway, deps)).rejects.toThrow('Too large')
      })
    })

    it('goes on with an Appium the user started when nothing else is connected', async () => {
      found.appiumAnswers = true
      expect(await ensureReady('/p', run, deps)).toMatchObject({ ready: true })
    })

    it('never gives an iPhone run a device, and stops one that could be on any iPhone', async () => {
      found.os = 'ios'
      expect(await ensureReady('/p', run, deps)).toMatchObject({ ready: true })
      expect(onlyDevice()).toBeUndefined()
      expect(deps.otherAndroidsConnected).not.toHaveBeenCalled()
      vi.mocked(deps.startDevice).mockClear()
      deps.namedDevice = vi.fn(async () => 'anyPhone' as const)
      const any = { ready: false, error: 'anyPhone' }
      expect(await ensureReady('/p', run, deps)).toEqual(any)
      expect(await ensureReady('/p', anyway, deps)).toEqual(any)
      expect(deps.startDevice).not.toHaveBeenCalled()
      // Also when no simulator was found, such as when their list can't be read
      found.device = null
      expect(await ensureReady('/p', anyway, deps)).toEqual(any)
    })

    it('is not needed for a recording, which names the device itself', async () => {
      deps.otherAndroidsConnected = vi.fn(async () => ['R58M'])
      found.appiumAnswers = true
      expect(await ensureReady('/p', {}, deps)).toEqual({ ready: true, udid: 'emulator-5554' })
      expect(deps.namedDevice).not.toHaveBeenCalled()
    })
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

describe('checkFirst', () => {
  const send = (event: MobileEvent): void => void events.push(event)

  it('shows as the first step, and gives the answer', async () => {
    expect(await checkFirst(async () => 3, send)).toBe(3)
    expect(events).toEqual([
      { type: 'prepare', step: 'checking', device: '' },
      { type: 'prepared' }
    ])
  })

  it('ends without an answer when cancelled, and passes on a failure', async () => {
    const hanging = checkFirst(() => new Promise(() => {}), send)
    cancelPrepare()
    expect(await hanging).toBeNull()
    expect(events.at(-1)).toEqual({ type: 'prepared' })
    await expect(checkFirst(() => Promise.reject(new Error('Oh')), send)).rejects.toThrow('Oh')
  })
})
