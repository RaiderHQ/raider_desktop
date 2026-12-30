// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { unprotectedIphone } from '../../../../src/main/handlers/mobile/iphone/named'

const REAL = '00008140-000A1B2C3D4E5F60'
const SIMULATOR = '8A6B8E4C-3D0F-4E57-9B0B-0C1F6B7E2A11'
let project: string
let env: NodeJS.ProcessEnv
// Fails, as devicectl sometimes does: the id alone has to be enough
const run = vi.fn<(file: string, args: string[]) => Promise<string>>()

const check = async (
  text: string,
  os: 'ios' | 'android' = 'ios',
  platform: NodeJS.Platform = 'darwin'
): Promise<unknown> => {
  await writeFile(join(project, 'config', 'capabilities.yml'), text)
  return unprotectedIphone(project, os, { run, env, home: '/h', platform })
}
const caps = (line: string): string => `platformName: iOS\nappium:options:\n  app: a.app\n  ${line}`

// The phones this computer has seen
const known = (udid?: string): void => {
  run.mockImplementation(async (_file: string, args: string[]) => {
    const device = { hardwareProperties: { udid }, deviceProperties: { name: 'My iPhone' } }
    const at = args.indexOf('--json-output')
    const answer = JSON.stringify({ result: { devices: [device] } })
    if (at > 0) await writeFile(args[at + 1], answer)
    return ''
  })
}

beforeEach(async () => {
  env = {}
  run.mockReset().mockRejectedValue(new Error('timed out'))
  project = await mkdtemp(join(tmpdir(), 'raider-named-'))
  await mkdir(join(project, 'config'))
})
afterEach(() => rm(project, { recursive: true, force: true }))

it.each([`udid: ${REAL}`, `:udid: ${REAL}`, `appium:udid: '${'a'.repeat(40)}'`])(
  'stops for a real iPhone nobody chose, also when the phones cannot be listed: %s',
  async (line) => expect(await check(caps(line))).toEqual({ reason: 'notChosen' })
)

it('stops when it cannot tell', async () => {
  // Ruby reads the first of two documents
  const two = `${caps(`udid: ${REAL}`)}\n---\nb: 1`
  expect(await check(two)).toEqual({ reason: 'settingsUnreadable' })
  // Without a system, and with one for a single run
  expect(await check(`appium:options:\n  udid: ${REAL}`)).toEqual({ reason: 'notChosen' })
  env.RAIDER_UDID = REAL
  expect(await check(caps('x: 1'))).toEqual({ reason: 'notChosen' })
  env.RAIDER_PLATFORM = 'ios'
  expect(await check(caps('x: 1'), 'android')).toEqual({ reason: 'notChosen' })
})

it('finds one in the code too', async () => {
  await writeFile(join(project, 'a.rb'), `caps['udid'] = '${REAL}'`)
  expect(await check(caps('x: 1'))).toEqual({ reason: 'notChosen' })
})

it("lets another computer's iPhone through, and names one of this computer", async () => {
  known('00008140-000000000000000A')
  expect(await check(caps(`udid: ${REAL}`))).toBeNull()
  known(REAL)
  expect(await check(caps(`udid: ${REAL.toLowerCase()}`))).toMatchObject({ phone: 'My iPhone' })
})

it('counts a phone without an id as seen', async () => {
  known(undefined)
  expect(await check(caps(`udid: ${REAL}`))).toEqual({ reason: 'notChosen' })
})

it('compares what could be a commit with the phones of this computer', async () => {
  const id = 'a'.repeat(40)
  await writeFile(join(project, 'a.rb'), `X = '${id}'`)
  expect(await check(caps('x: 1'))).toBeNull()
  known('b'.repeat(40))
  expect(await check(caps('x: 1'))).toBeNull()
  known(id)
  expect(await check(caps('x: 1'))).toMatchObject({ reason: 'notChosen' })
})

it('stops on other systems only when the project can reach an iPhone there', async () => {
  const named = caps(`udid: ${REAL}`)
  expect(await check(named, 'ios', 'win32')).toBeNull()
  const agent = `${named}\n  usePreinstalledWDA: true`
  expect(await check(agent, 'ios', 'win32')).toEqual({ reason: 'macOnly' })
  expect(await check(agent.replace(REAL, SIMULATOR), 'ios', 'linux')).toBeNull()
})

it('lets simulators and Android through', async () => {
  expect(await check(caps(`udid: ${SIMULATOR}`))).toBeNull()
  expect(await check(caps('udid:'))).toBeNull()
  // An Android project whose system Raider can't tell
  expect(await check('appium:options:\n  platformName: Android\n  udid: R58M123ABC')).toBeNull()
  expect(await check(caps('x: 1'))).toBeNull()
  const both = `android:\n  appium:options:\n    udid: R58M\nios:\n  appium:options:\n    app: a`
  expect(await check(both)).toBeNull()
  env.RAIDER_UDID = 'R58M'
  expect(await check(both, 'android')).toBeNull()
})
