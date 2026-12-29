// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'http'
import { mkdtemp, readFile, rm } from 'fs/promises'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { appiumStatus } from '../../../src/main/handlers/mobile/appiumStatus'
import {
  ownsAppium,
  startAppium,
  stopAppium,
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

const listen = async (answer: string | null, status = 200): Promise<number> => {
  const server = createServer((_request, response) => {
    if (answer === null) return
    response.statusCode = status
    response.end(answer)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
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
