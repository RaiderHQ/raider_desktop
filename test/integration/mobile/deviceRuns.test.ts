// @vitest-environment node
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { deviceRuns } from '../../../src/main/handlers/mobile/deviceRuns'
import { findAndroidSdk, type RunTool } from '../../../src/main/handlers/mobile/tools'

vi.mock('../../../src/main/handlers/mobile/tools', () => ({
  deviceTools: vi.fn(async (overrides: object) => overrides),
  findAndroidSdk: vi.fn(),
  systemProgram: (name: string): string => `/usr/bin/${name}`
}))

const answers = (answer: string | Error): { run: Mock<RunTool> } => {
  const run = vi.fn<RunTool>(async () => {
    if (answer instanceof Error) throw answer
    return answer
  })
  return { run }
}
const booted = (...udids: string[]): string =>
  JSON.stringify({ devices: { 'iOS-26-0': udids.map((udid) => ({ udid, state: 'Booted' })) } })
const list = (...lines: string[]): string => ['List of devices attached', ...lines, ''].join('\n')

beforeEach(() => {
  vi.mocked(findAndroidSdk).mockResolvedValue({ adb: '/sdk/adb' } as never)
})

describe('deviceRuns', () => {
  it.each([
    ['the simulator runs', booted('A', 'B'), true],
    ['another one runs', booted('B'), false],
    ['none runs', booted(), false],
    ['there is no list', 'error', null],
    ['the tool fails', new Error('timed out'), null]
  ])('on iOS, when %s', async (_when, answer, runs) => {
    expect(await deviceRuns('ios', 'A', answers(answer))).toBe(runs)
  })

  it.each([
    ['the emulator runs', 'emulator-5554', list('emulator-5554\tdevice'), true],
    ['it was just closed', 'emulator-5554', list('emulator-5554\toffline'), false],
    ['another one runs', 'emulator-5554', list('emulator-5556\tdevice'), false],
    ['nothing runs', 'emulator-5554', list(), false],
    ['something else drops out for a moment', 'R58M', list('R58M\toffline'), null],
    ['there is no list', 'emulator-5554', '', null],
    ['the tool fails', 'emulator-5554', new Error('timed out'), null]
  ])('on Android, when %s', async (_when, udid, answer, runs) => {
    const tools = answers(answer)
    expect(await deviceRuns('android', udid, tools)).toBe(runs)
    expect(tools.run.mock.calls).toEqual([['/sdk/adb', ['devices'], expect.anything()]])
  })

  it('does not know without the id, or without the Android tools', async () => {
    expect(await deviceRuns('ios', undefined, answers(booted()))).toBeNull()
    vi.mocked(findAndroidSdk).mockResolvedValue(null)
    expect(await deviceRuns('android', 'emulator-5554', answers(list()))).toBeNull()
  })
})
