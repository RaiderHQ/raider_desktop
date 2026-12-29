// Starts a simulator or emulator that is already on this computer and waits until it can be
// used. Never creates, erases or deletes one, and never stops one: starting it again is slow.

import { spawn } from 'child_process'
import { setTimeout as sleep } from 'timers/promises'
import type { MobileDevice, PrepareStep } from '@shared/types/mobile'
import { safeWarn } from '../../utils/safeLog'
import { findAndroidSdk, systemProgram, type DeviceTools } from './tools'

export type DeviceStart = 'ready' | 'deviceFailed' | 'deviceTimeout'

export interface StartDevice {
  tools: DeviceTools
  signal: AbortSignal
  onStep: (step: PrepareStep) => void
  /** What Appium calls the device, once it is ready: no other one, nor a real phone, has it */
  onReady?: (udid: string) => void
  bootMs?: number
  /** How long to go on looking for an emulator after the program that starts it ended */
  graceMs?: number
  pollMs?: number
  /** Starts the emulator program, which stays open; calls back when it ends */
  launch?: (file: string, args: string[], env: NodeJS.ProcessEnv, onExit: () => void) => void
}

const BOOT_MS = 5 * 60_000
const GRACE_MS = 15_000

const messageOf = (error: unknown): unknown => (error instanceof Error ? error.message : error)

/** Whether a simulator runs or is starting, whoever started it */
async function isBooting(
  udid: string,
  { run }: DeviceTools,
  signal: AbortSignal
): Promise<boolean> {
  const list = await run(systemProgram('xcrun'), ['simctl', 'list', 'devices', '--json'], {
    signal
  })
  const { devices } = JSON.parse(list) as {
    devices: Record<string, Array<{ udid?: string; state?: string }>>
  }
  const found = Object.values(devices)
    .flat()
    .find((simulator) => simulator.udid === udid)
  return found?.state === 'Booting' || found?.state === 'Booted'
}

async function startSimulator(
  udid: string,
  { tools, signal, onStep, onReady, bootMs = BOOT_MS }: StartDevice
): Promise<DeviceStart> {
  const { run } = tools
  const xcrun = systemProgram('xcrun')
  const booted = await run(xcrun, ['simctl', 'list', 'devices', 'booted', '--json'], { signal })
  if (!booted.includes(`"${udid}"`)) {
    onStep('startingDevice')
    try {
      await run(xcrun, ['simctl', 'boot', udid], { signal, timeoutMs: 60_000 })
    } catch (error) {
      signal.throwIfAborted()
      safeWarn('Starting the simulator failed:', messageOf(error))
      // It fails too when someone else is just starting it; otherwise there is nothing to wait for
      if (!(await isBooting(udid, tools, signal))) return 'deviceFailed'
    }
    await run(systemProgram('open'), ['-a', 'Simulator', '--args', '-CurrentDeviceUDID', udid], {
      signal
    }).catch((error) => {
      signal.throwIfAborted()
      safeWarn('Showing the simulator failed:', messageOf(error))
    })
    onStep('waitingForDevice')
  }
  const started = Date.now()
  try {
    await run(xcrun, ['simctl', 'bootstatus', udid], { signal, timeoutMs: bootMs })
    onReady?.(udid)
    return 'ready'
  } catch (error) {
    signal.throwIfAborted()
    safeWarn('The simulator did not finish starting:', messageOf(error))
    return Date.now() - started >= bootMs ? 'deviceTimeout' : 'deviceFailed'
  }
}

const launchEmulator: NonNullable<StartDevice['launch']> = (file, args, env, onExit) => {
  // Its own process group and no pipes, so it stays open when the app quits
  const child = spawn(file, args, { env, detached: true, stdio: 'ignore' })
  child.on('error', onExit)
  child.on('exit', onExit)
  child.unref()
}

// The emulators this app started that haven't ended, by id. One that is only just starting isn't
// in adb's list yet, and starting it again would only give a second program that ends at once.
const launched = new Set<string>()

/** The running emulators in `adb devices`; real phones have other names */
export const emulatorSerials = (devices: string): string[] =>
  [...devices.matchAll(/^(emulator-\d+)\s/gm)].map((match) => match[1])

async function startEmulator(
  avd: string,
  {
    tools,
    signal,
    onStep,
    onReady,
    bootMs = BOOT_MS,
    graceMs = GRACE_MS,
    pollMs = 2000,
    launch = launchEmulator
  }: StartDevice
): Promise<DeviceStart> {
  const sdk = await findAndroidSdk(tools)
  if (!sdk?.adb || !sdk.emulator) return 'deviceFailed'
  // One that is only just starting doesn't answer yet
  const adb = async (...args: string[]): Promise<string> => {
    try {
      return await tools.run(sdk.adb!, args, { signal, timeoutMs: 15_000 })
    } catch {
      signal.throwIfAborted()
      return ''
    }
  }
  const find = async (): Promise<string | null> => {
    for (const serial of emulatorSerials(await adb('devices'))) {
      const told = await adb('-s', serial, 'emu', 'avd', 'name')
      // Its console says nothing when ~/.emulator_console_auth_token is empty or not readable
      const name = told.trim()
        ? told
        : await adb('-s', serial, 'shell', 'getprop', 'ro.boot.qemu.avd_name')
      if (name.split(/\r?\n/)[0].trim() === avd) return serial
    }
    return null
  }
  let serial = await find()
  // Set when the program ended: then only one that something else started can still appear
  let giveUpAt = Infinity
  if (!serial && !launched.has(avd)) {
    onStep('startingDevice')
    launched.add(avd)
    // Closing it would otherwise save its whole memory, several GB, next to the emulator's files.
    // One saved before is still used, so only an emulator without one starts slower
    const args = ['-avd', avd, '-no-snapshot-save']
    launch(sdk.emulator, args, { ...tools.env, ANDROID_HOME: sdk.root }, () => {
      launched.delete(avd)
      giveUpAt = Date.now() + graceMs
    })
  }
  onStep('waitingForDevice')
  const deadline = Date.now() + bootMs
  while (Date.now() < deadline) {
    serial ??= await find()
    if (serial) {
      const booted = await adb('-s', serial, 'shell', 'getprop', 'sys.boot_completed')
      if (booted.trim() === '1') {
        onReady?.(serial)
        return 'ready'
      }
    } else if (Date.now() >= giveUpAt) return 'deviceFailed'
    await sleep(pollMs, undefined, { signal })
  }
  return 'deviceTimeout'
}

/** `device` comes from this computer's own list, never from a project or the renderer */
export async function startDevice(
  device: MobileDevice,
  options: StartDevice
): Promise<DeviceStart> {
  try {
    return await (device.os === 'ios'
      ? startSimulator(device.id, options)
      : startEmulator(device.id, options))
  } catch (error) {
    options.signal.throwIfAborted()
    safeWarn('Starting the device failed:', messageOf(error))
    return 'deviceFailed'
  }
}
