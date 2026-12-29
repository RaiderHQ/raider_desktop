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
    (calls: string[][], booted: string, fail: string[] = []): RunTool =>
    async (file, args) => {
      calls.push([file, ...args])
      if (fail.includes(args[1])) throw new Error(args[1])
      return args[1] === 'list' ? booted : ''
    }

  it('is started by its id, shown, and waited for', async () => {
    const calls: string[][] = []
    // "Already booted" is an error too, so only bootstatus decides
    expect(await startDevice(phone, options(simctl(calls, '{}', ['boot'])))).toBe('ready')
    expect(calls).toEqual([
      ['/usr/bin/xcrun', 'simctl', 'list', 'devices', 'booted', '--json'],
      ['/usr/bin/xcrun', 'simctl', 'boot', 'UDID-1'],
      ['/usr/bin/open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', 'UDID-1'],
      ['/usr/bin/xcrun', 'simctl', 'bootstatus', 'UDID-1']
    ])
    expect(steps).toEqual(['startingDevice', 'waitingForDevice'])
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
    const launch = vi.fn(() => {
      state.running = true
    })
    expect(await startDevice(phone, options(adb(state), { launch }))).toBe('ready')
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

  it('says when the program ends, or takes too long', async () => {
    const run = adb({ running: false, bootedAfter: 0 })
    const launch: StartDevice['launch'] = (_file, _args, _env, onExit) => onExit()
    expect(await startDevice(phone, options(run, { launch }))).toBe('deviceFailed')
    expect(await startDevice(phone, options(run, { launch: vi.fn(), bootMs: 20 }))).toBe(
      'deviceTimeout'
    )
  })

  it('stops waiting when cancelled', async () => {
    const controller = new AbortController()
    const run = adb({ running: false, bootedAfter: 0 })
    const launch = (): void => controller.abort()
    await expect(
      startDevice(phone, options(run, { launch, signal: controller.signal }))
    ).rejects.toThrow()
  })
})
