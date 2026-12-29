// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { startDevice, type StartDevice } from '../../../src/main/handlers/mobile/startDevice'
import type { RunTool } from '../../../src/main/handlers/mobile/tools'
import { fakeTools, program } from './fakePrograms'

let home: string
let steps: string[]
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'start-'))
  steps = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const options = (run: RunTool, more: Partial<StartDevice> = {}): StartDevice => ({
  tools: fakeTools(home, run),
  signal: new AbortController().signal,
  onStep: (step) => steps.push(step),
  pollMs: 1,
  ...more
})

describe('a simulator', () => {
  const phone = { os: 'ios' as const, id: 'UDID-1', name: 'iPhone 17', version: '26.0' }
  const simctl =
    (calls: string[][], booted: string, fail: string[] = [], state = 'Booting'): RunTool =>
    async (file, args) => {
      calls.push([file, ...args])
      if (fail.includes(args[1])) throw new Error(args[1])
      if (args[1] !== 'list') return ''
      if (args.includes('booted')) return booted
      return JSON.stringify({ devices: { ios: [{ udid: 'UDID-1', state }] } })
    }

  it('is started by its id, shown, and waited for', async () => {
    const calls: string[][] = []
    const onReady = vi.fn()
    expect(await startDevice(phone, options(simctl(calls, '{}'), { onReady }))).toBe('ready')
    expect(onReady).toHaveBeenCalledWith('UDID-1')
    expect(calls).toEqual([
      ['/usr/bin/xcrun', 'simctl', 'list', 'devices', 'booted', '--json'],
      ['/usr/bin/xcrun', 'simctl', 'boot', 'UDID-1'],
      ['/usr/bin/open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', 'UDID-1'],
      ['/usr/bin/xcrun', 'simctl', 'bootstatus', 'UDID-1']
    ])
    expect(steps).toEqual(['startingDevice', 'waitingForDevice'])
  })

  it('is waited for when someone else is just starting it', async () => {
    expect(await startDevice(phone, options(simctl([], '{}', ['boot'])))).toBe('ready')
  })

  it('fails at once when it cannot start', async () => {
    const calls: string[][] = []
    const run = simctl(calls, '{}', ['boot'], 'Shutdown')
    expect(await startDevice(phone, options(run))).toBe('deviceFailed')
    expect(calls.map((call) => call[2])).toEqual(['list', 'boot', 'list'])
  })

  it('is left as it is when it runs already', async () => {
    const calls: string[][] = []
    expect(await startDevice(phone, options(simctl(calls, '{"udid" : "UDID-1"}')))).toBe('ready')
    expect(calls.map((call) => call[2])).toEqual(['list', 'bootstatus'])
    expect(steps).toEqual([])
  })

  it('says when it fails, or takes too long', async () => {
    const run = simctl([], '{}', ['bootstatus'])
    expect(await startDevice(phone, options(run))).toBe('deviceFailed')
    expect(await startDevice(phone, options(run, { bootMs: 0 }))).toBe('deviceTimeout')
  })

  it('stops waiting when cancelled', async () => {
    const controller = new AbortController()
    const run: RunTool = async (_file, args) => {
      if (args[1] !== 'bootstatus') return ''
      controller.abort()
      throw new Error('killed')
    }
    await expect(startDevice(phone, options(run, { signal: controller.signal }))).rejects.toThrow()
  })
})

describe('an emulator', () => {
  const phone = { os: 'android' as const, id: 'Raider_C', name: 'Raider C', version: '15' }
  let sdk: string
  beforeEach(async () => {
    sdk = join(home, 'Library', 'Android', 'sdk')
    await program(join(sdk, 'platform-tools', 'adb'))
    await program(join(sdk, 'emulator', 'emulator'))
  })

  /** adb with one other emulator and a real phone; ours once `running` */
  const adb = (state: { running: boolean; bootedAfter: number }): RunTool => {
    return async (_file, args) => {
      const list = 'List of devices attached\nemulator-5554\tdevice\nR58M\tdevice\n'
      if (args[0] === 'devices') return state.running ? `${list}emulator-5556\toffline\n` : list
      if (args[2] === 'emu') return args[1] === 'emulator-5556' ? 'Raider_C\r\nOK\r\n' : 'Other\nOK'
      return args[1] === 'emulator-5556' && state.bootedAfter-- <= 0 ? '1\n' : '\n'
    }
  }

  it('is started by its id and waited for until Android is up', async () => {
    const state = { running: false, bootedAfter: 2 }
    let end = (): void => {}
    const launch = vi.fn((_file, _args, _env, onExit: () => void) => {
      state.running = true
      end = onExit
    })
    const onReady = vi.fn()
    expect(await startDevice(phone, options(adb(state), { launch, onReady }))).toBe('ready')
    // Not the other emulator, and not the phone that is plugged in
    expect(onReady.mock.calls).toEqual([['emulator-5556']])
    end()
    expect(launch).toHaveBeenCalledTimes(1)
    expect(launch.mock.calls[0].slice(0, 2)).toEqual([
      join(sdk, 'emulator', 'emulator'),
      ['-avd', 'Raider_C', '-no-snapshot-save']
    ])
    expect(steps).toEqual(['startingDevice', 'waitingForDevice'])
  })

  it('is not started a second time', async () => {
    const launch = vi.fn()
    const run = adb({ running: true, bootedAfter: 0 })
    expect(await startDevice(phone, options(run, { launch }))).toBe('ready')
    expect(launch).not.toHaveBeenCalled()
  })

  it('is recognised when its console does not say its name', async () => {
    const launch = vi.fn()
    const run: RunTool = async (_file, args) => {
      if (args[0] === 'devices') return 'List of devices attached\nemulator-5554\tdevice\n'
      // What adb does when the console's token file is empty: nothing, and no error
      if (args[2] === 'emu') return ''
      return args[4] === 'ro.boot.qemu.avd_name' ? 'Raider_C\n' : '1\n'
    }
    expect(await startDevice(phone, options(run, { launch, bootMs: 50 }))).toBe('ready')
    expect(launch).not.toHaveBeenCalled()
  })

  it('says when the program ends, or takes too long', async () => {
    const run = adb({ running: false, bootedAfter: 0 })
    const launch: StartDevice['launch'] = (_file, _args, _env, onExit) => onExit()
    expect(await startDevice(phone, options(run, { launch, graceMs: 5 }))).toBe('deviceFailed')
    let end = (): void => {}
    const silent: StartDevice['launch'] = (_file, _args, _env, onExit) => (end = onExit)
    expect(await startDevice(phone, options(run, { launch: silent, bootMs: 20 }))).toBe(
      'deviceTimeout'
    )
    end()
  })

  it('that was cancelled while it started is waited for, not started again', async () => {
    const state = { running: false, bootedAfter: 0 }
    const controller = new AbortController()
    let end = (): void => {}
    const first: StartDevice['launch'] = (_file, _args, _env, onExit) => {
      end = onExit
      controller.abort()
    }
    await expect(
      startDevice(phone, options(adb(state), { launch: first, signal: controller.signal }))
    ).rejects.toThrow()
    const second = vi.fn()
    const pending = startDevice(phone, options(adb(state), { launch: second }))
    setTimeout(() => (state.running = true), 20)
    expect(await pending).toBe('ready')
    expect(second).not.toHaveBeenCalled()
    end()
  })

  it('that something else is starting is found after the second program ended', async () => {
    const state = { running: false, bootedAfter: 0 }
    const launch: StartDevice['launch'] = (_file, _args, _env, onExit) => {
      onExit()
      setTimeout(() => (state.running = true), 20)
    }
    expect(await startDevice(phone, options(adb(state), { launch, graceMs: 2000 }))).toBe('ready')
  })

  it('stops waiting when cancelled', async () => {
    const controller = new AbortController()
    const run = adb({ running: false, bootedAfter: 0 })
    const launch: StartDevice['launch'] = (_file, _args, _env, onExit) => {
      controller.abort()
      onExit()
    }
    await expect(
      startDevice(phone, options(run, { launch, signal: controller.signal }))
    ).rejects.toThrow()
  })
})
