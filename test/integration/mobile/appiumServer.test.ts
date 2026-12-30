// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'http'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { appiumStatus } from '../../../src/main/handlers/mobile/appiumStatus'
import {
  endRunAppium,
  ownsAppium,
  startAppium,
  stopAppium,
  stopAppiumOnQuit,
  waitForOldServer,
  type StartAppium
} from '../../../src/main/handlers/mobile/appiumServer'
import { fakeTools, installed } from './fakePrograms'

const STATUS = { value: { ready: true, build: { version: '3.9.1' } } }

/** Answers like Appium; starts a child in its own group, as WebDriverAgent's xcodebuild is */
const FAKE_APPIUM = `
const { spawn } = require('child_process')
const fs = require('fs')
const child = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' })
fs.writeFileSync(process.env.REPORT, JSON.stringify({
  args: process.argv.slice(2), home: process.env.APPIUM_HOME, pid: process.pid, child: child.pid
}))
fs.appendFileSync(process.env.REPORT + '.starts', 'x')
const at = process.argv
require('http').createServer((q, r) => r.end(${JSON.stringify(JSON.stringify(STATUS))}))
  .listen(Number(at[at.indexOf('--port') + 1]), at[at.indexOf('--address') + 1])
process.once('SIGTERM', () => process.exit(0))
`

let home: string
let servers: Server[]

const listen = async (answer: string | null, status = 200, port = 0): Promise<number> => {
  const server = createServer((_request, response) => {
    if (answer === null) return
    response.statusCode = status
    response.end(answer)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}
const close = async (server: Server): Promise<void> => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'server-'))
  servers = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(async () => {
  await stopAppium()
  await Promise.all(servers.map(close))
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
  await rm(home, { recursive: true, force: true })
})

describe('appiumStatus', () => {
  const state = async (answer: string | null, status = 200): Promise<string> =>
    appiumStatus({ port: await listen(answer, status), timeoutMs: 200 })

  it('knows Appium from another program', async () => {
    expect(await state(JSON.stringify(STATUS))).toBe('appium')
    expect(await state('{"value":{"build":{"version":"1.22.3"}}}')).toBe('appium')
    expect(await state('{"value":{"ready":false,"build":{"version":"3.9.1"}}}')).toBe('other')
    expect(await state(JSON.stringify(STATUS), 500)).toBe('other')
    expect(await state('<html>')).toBe('other')
    expect(await state('null')).toBe('other')
    expect(await state('{"value":{"ready":true,"nodes":[]}}')).toBe('other')
    expect(await state('x'.repeat(100_000))).toBe('other')
    expect(await state(null)).toBe('other')
  })

  it('knows when nothing answers', async () => {
    const port = await listen('')
    await close(servers.pop()!)
    expect(await appiumStatus({ port })).toBe('free')
  })
})

describe('startAppium', () => {
  let port: number
  const report = async (): Promise<{ args: string[]; home: string; pid: number; child: number }> =>
    JSON.parse(await readFile(join(home, 'report'), 'utf-8'))

  const options = async (
    main = FAKE_APPIUM,
    more: Partial<StartAppium> = {}
  ): Promise<StartAppium> => ({
    tools: fakeTools(home, async () => '', {
      REPORT: join(home, 'report'),
      PATH: process.env.PATH
    }),
    node: process.execPath,
    install: { main: await installed(home, 'appium', { main }), home: join(home, 'drivers') },
    folder: join(home, 'server'),
    signal: new AbortController().signal,
    ...more
  })

  beforeEach(async () => {
    port = await listen('')
    await close(servers.pop()!)
    process.defaultApp = true
    vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(port))
  })

  it('starts it for this computer only, once, with nothing loosened', async () => {
    const start = await options()
    expect(await startAppium(start)).toBe(true)
    expect(await startAppium(start)).toBe(true)
    expect(ownsAppium()).toBe(true)
    const { args, home: drivers } = await report()
    expect(args).toEqual([
      'server',
      '--address',
      '127.0.0.1',
      '--port',
      String(port),
      '--log-level',
      'warn',
      '--config',
      join(home, 'server', 'config.json')
    ])
    expect(drivers).toBe(join(home, 'drivers'))
    expect(await readFile(join(home, 'report.starts'), 'utf-8')).toBe('x')
  })

  it('stops it with what it started, even in another process group', async () => {
    await startAppium(await options())
    const { pid, child } = await report()
    expect(alive(child)).toBe(true)
    await stopAppium()
    expect(ownsAppium()).toBe(false)
    expect(alive(pid)).toBe(false)
    await vi.waitFor(() => expect(alive(child)).toBe(false))
  })

  it('starts a new one when it needs other tools', async () => {
    const start = await options()
    await startAppium(start)
    const first = (await report()).pid
    const install = { ...start.install, home: join(home, 'other') }
    expect(await startAppium({ ...start, install })).toBe(true)
    expect(alive(first)).toBe(false)
    expect((await report()).pid).not.toBe(first)
  })

  it("has a run's device for that run only", async () => {
    const start = await options()
    await startAppium(start)
    // Without one it can stay for the next run
    await endRunAppium()
    expect(ownsAppium()).toBe(true)
    const pids = [(await report()).pid]
    for (const onlyDevice of ['emulator-5554', 'emulator-5556']) {
      expect(await startAppium({ ...start, onlyDevice })).toBe(true)
      const { args, pid } = await report()
      expect(args[args.indexOf('--default-capabilities') + 1]).toBe(
        JSON.stringify({ 'appium:udid': onlyDevice })
      )
      expect(alive(pids.at(-1)!)).toBe(false)
      pids.push(pid)
    }
    // Run again, before the last run's Appium is gone
    const ending = endRunAppium()
    expect(await startAppium({ ...start, onlyDevice: 'emulator-5556' })).toBe(true)
    await ending
    expect((await report()).pid).not.toBe(pids.at(-1))
    await endRunAppium()
    expect(ownsAppium()).toBe(false)
  })

  it("has a real iPhone's defaults for one run only", async () => {
    const defaults = { 'appium:udid': 'I1', 'appium:noReset': true }
    expect(await startAppium({ ...(await options()), defaults })).toBe(true)
    const { args } = await report()
    expect(JSON.parse(args[args.indexOf('--default-capabilities') + 1])).toEqual(defaults)
    await endRunAppium()
    expect(ownsAppium()).toBe(false)
  })

  it('starts one for two callers at once', async () => {
    const start = await options()
    expect(await Promise.all([startAppium(start), startAppium(start)])).toEqual([true, true])
    expect(await readFile(join(home, 'report.starts'), 'utf-8')).toBe('x')
  })

  it('starts none when something took the port since the checks', async () => {
    await listen(JSON.stringify(STATUS), 200, port)
    expect(await startAppium(await options())).toBe(false)
    expect(ownsAppium()).toBe(false)
    await expect(readFile(join(home, 'report.starts'))).rejects.toThrow()
  })

  it.each([
    ['still starting', 'setInterval(() => {}, 1000)'],
    ['listening somewhere else', "require('http').createServer().listen(0, '127.0.0.1')"],
    [
      'about to find the port taken',
      `setTimeout(() => {
        const at = process.argv
        require('http').createServer().listen(Number(at[at.indexOf('--port') + 1]), '127.0.0.1')
      }, 1000)`
    ]
  ])('does not take another Appium for its own, which is %s', async (_state, main) => {
    const pending = startAppium(await options(main, { startMs: 2500 }))
    await vi.waitFor(() => expect(ownsAppium()).toBe(true))
    await listen(JSON.stringify(STATUS), 200, port)
    expect(await pending).toBe(false)
    expect(ownsAppium()).toBe(false)
    expect(await appiumStatus({ port })).toBe('appium')
  })

  it("goes on when one of Appium's own threads ends its input", async () => {
    const threads = `new (require('worker_threads').Worker)('setTimeout(() => {}, 100)', { eval: true })`
    await startAppium(await options(FAKE_APPIUM + threads))
    const { pid } = await report()
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(alive(pid)).toBe(true)
  })

  it('ends only what it started, not another program that got the same number', async () => {
    // The child becomes another program while Appium stops
    const main = FAKE_APPIUM.replace(
      "spawn('sleep', ['300']",
      "spawn('/bin/sh', ['-c', process.env.CHILD]"
    ).replace(
      'process.exit(0)',
      "{ process.kill(child.pid, 'SIGUSR1'); setTimeout(() => process.exit(0), 500) }"
    )
    const start = await options(main)
    start.tools.env.CHILD = 'trap "exec /bin/sleep 301" USR1; while :; do /bin/sleep 0.05; done'
    await startAppium(start)
    const { child } = await report()
    await stopAppium()
    expect(alive(child)).toBe(true)
    process.kill(child, 'SIGKILL')
  })

  it('an app that is opened again waits for the one that is still stopping', async () => {
    const slow = FAKE_APPIUM.replace('process.exit(0)', 'setTimeout(() => process.exit(0), 700)')
    await startAppium(await options(slow))
    const { pid } = await report()
    stopAppiumOnQuit()
    await vi.waitFor(async () =>
      expect(await readFile(join(home, 'server', 'stopping'), 'utf-8')).toMatch(
        new RegExp(`^${pid} .+ 20\\d\\d$`)
      )
    )
    await waitForOldServer(join(home, 'server'), new AbortController().signal)
    expect(alive(pid)).toBe(false)
    // A number left behind by a crash is somebody else's by now, which its start time shows
    await writeFile(join(home, 'server', 'stopping'), `${process.pid} Thu Jan  1 10:00:00 2026`)
    const before = Date.now()
    await waitForOldServer(join(home, 'server'), new AbortController().signal, 5000)
    expect(Date.now() - before).toBeLessThan(2000)
    // Without one it is waited for once only
    await writeFile(join(home, 'server', 'stopping'), String(process.pid))
    await waitForOldServer(join(home, 'server'), new AbortController().signal, 300)
    await expect(readFile(join(home, 'server', 'stopping'))).rejects.toThrow()
  })

  it('says when it ends by itself or never answers', async () => {
    expect(await startAppium(await options('process.exit(3)'))).toBe(false)
    expect(ownsAppium()).toBe(false)
    const hangs = await options('setInterval(() => {}, 1000)', { startMs: 300 })
    expect(await startAppium(hangs)).toBe(false)
    expect(ownsAppium()).toBe(false)
  })

  it('leaves nothing running when cancelled', async () => {
    const controller = new AbortController()
    const pending = startAppium(
      await options('setInterval(() => {}, 1000)', { signal: controller.signal })
    )
    await vi.waitFor(() => expect(ownsAppium()).toBe(true))
    controller.abort()
    await expect(pending).rejects.toThrow()
    expect(ownsAppium()).toBe(false)
  })
})
