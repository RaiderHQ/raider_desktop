// The Appium server this app starts, at most one. A server the user started is never touched.

import { spawn, type ChildProcess } from 'child_process'
import { mkdir, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { setTimeout as sleep } from 'timers/promises'
import { safeWarn } from '../../utils/safeLog'
import { APPIUM_HOST, appiumPort, appiumStatus } from './appiumStatus'
import { exited, killTree } from './childTree'
import { isNotedRunning, START_ENV, startArgs } from './processNote'
import { appiumEnv, type AppiumInstall, type DeviceTools } from './tools'

const START_MS = 60_000
const POLL_MS = 250
// Longer than the guard gives Appium, so this only ends an Appium the guard couldn't
const STOP_MS = 20_000
const LOG_TAIL = 4000
const LISTENING = 'raider: this Appium has the port'

/**
 * Loaded into Appium before its own code. It says when this Appium itself has the port, as another
 * one that the user started in the meantime would answer there just the same. When the app closes Appium's input, or dies, Appium
 * is asked to stop: it ends its sessions, and with them the xcodebuild that runs on an iPhone.
 * Whatever it started that is still there afterwards is ended too, and nothing else.
 */
const GUARD = `'use strict'
// Appium's own worker threads load this too, and have an input that has ended
if (!require('worker_threads').isMainThread) return
const { execFileSync } = require('child_process')
const { rmSync, writeFileSync } = require('fs')
const { Server } = require('net')
const { join } = require('path')
const note = join(__dirname, 'stopping')
const STOP_MS = 15000
process.execArgv = []
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {})

const port = Number(process.argv[process.argv.indexOf('--port') + 1])
const { listen } = Server.prototype
Server.prototype.listen = function (...args) {
  this.once('listening', () => {
    if (this.address()?.port === port) process.stdout.write('${LISTENING}\\n')
  })
  return listen.apply(this, args)
}

const processes = () => {
  const found = new Map()
  try {
    const list = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024
    })
    for (const line of list.split('\\n')) {
      const match = line.match(/^\\s*(\\d+)\\s+(\\d+)\\s+(.*)$/)
      if (match) found.set(Number(match[1]), { parent: Number(match[2]), command: match[3] })
    }
  } catch {}
  return found
}

const started = new Map()
const remember = () => {
  const all = processes()
  const below = new Set([process.pid])
  for (let size = 0; size !== below.size; ) {
    size = below.size
    for (const [pid, { parent }] of all) if (below.has(parent)) below.add(pid)
  }
  below.delete(process.pid)
  for (const pid of below) started.set(pid, all.get(pid).command)
}

let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  try {
    let start = ''
    try {
      const args = ${JSON.stringify(startArgs(0)).replace('"0"', 'String(process.pid)')}
      const env = { ...process.env, ...${JSON.stringify(START_ENV)} }
      start = execFileSync('/bin/ps', args, { encoding: 'utf8', env, timeout: 5000 }).trim()
    } catch {}
    writeFileSync(note, [process.pid, start].filter(Boolean).join(' '))
  } catch {}
  remember()
  setTimeout(() => process.exit(1), STOP_MS)
  process.kill(process.pid, 'SIGTERM')
}
process.stdin.on('end', stop).on('close', stop).on('error', stop).resume()

process.on('exit', () => {
  if (stopping) rmSync(note, { force: true })
  const now = processes()
  for (const [pid, command] of started) {
    if (now.get(pid)?.command !== command) continue
    try {
      process.kill(pid, 'SIGTERM')
    } catch {}
  }
})
`

interface OwnServer {
  child: ChildProcess
  /** What it was started with; an Appium started differently needs a new server */
  key: string
  /** Set for one run: see StartAppium */
  onlyDevice?: string
  defaults?: Record<string, unknown>
  /** Whether it has the port, so that what answers there is this server */
  listening: boolean
}

let own: OwnServer | null = null

/** Whether the server that answers is this app's own */
export const ownsAppium = (): boolean => own !== null

/** Stops this app's Appium and what it started; resolves once it is gone */
export async function stopAppium(): Promise<void> {
  const server = own
  if (!server) return
  server.child.stdin?.end()
  await exited(server.child, STOP_MS)
}

/** After a run: stops this app's Appium if it was only for that run's device */
export async function endRunAppium(): Promise<void> {
  if (own?.onlyDevice || own?.defaults) await stopAppium()
}

/**
 * For quitting: asks this app's Appium to stop without waiting. It ends its sessions by itself,
 * which can take a few seconds after the app is gone.
 */
export function stopAppiumOnQuit(): void {
  if (process.platform === 'win32' && own) killTree(own.child)
  own?.child.stdin?.end()
}

/**
 * After quitting, this app's Appium needs a few seconds to stop, and still answers. An app that
 * is opened again right away waits for it instead of taking it for an Appium the user started.
 */
export async function waitForOldServer(
  folder: string,
  signal: AbortSignal,
  waitMs = STOP_MS
): Promise<void> {
  const note = join(folder, 'stopping')
  const old = await readFile(note, 'utf-8').catch(() => '')
  if (!old) return
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline && (await isNotedRunning(old))) {
    await sleep(POLL_MS, undefined, { signal })
  }
  await rm(note, { force: true })
}

export interface StartAppium {
  tools: DeviceTools
  node: string
  install: AppiumInstall
  /** Where its guard and its (empty) settings are kept, and where it runs */
  folder: string
  signal: AbortSignal
  /**
   * The Android device for sessions that name none. Appium would hand it to every session, an
   * iPhone's too, so a server with one is only for one run and is stopped after it.
   */
  onlyDevice?: string
  /** For a run on a real iPhone: what its sessions get unless the project says otherwise */
  defaults?: Record<string, unknown>
  startMs?: number
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Makes sure this app's Appium answers. False when it doesn't start, also because another program
 * has the port by now; throws when cancelled. One at a time: a second caller waits, then finds the
 * first one's.
 */
export function startAppium(options: StartAppium): Promise<boolean> {
  const work = queue.then(() => start(options))
  queue = work.catch(() => undefined)
  return work
}

async function start({
  tools,
  node,
  install,
  folder,
  signal,
  onlyDevice,
  defaults,
  startMs = START_MS
}: StartAppium): Promise<boolean> {
  const env = await appiumEnv(tools, node, install.home)
  const { ANDROID_HOME, JAVA_HOME } = env
  const key = JSON.stringify([
    node,
    install.main,
    install.home,
    ANDROID_HOME,
    JAVA_HOME,
    onlyDevice,
    defaults
  ])
  // One that is already stopping still answers for a moment
  if (own && (own.key !== key || own.child.stdin?.writableEnded)) await stopAppium()
  signal.throwIfAborted()
  if (!own) {
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const guard = join(folder, 'guard.cjs')
    // Named explicitly, so that no settings file from another folder can loosen anything
    const config = join(folder, 'config.json')
    await writeFile(guard, GUARD, { mode: 0o600 })
    await writeFile(config, '{}\n', { mode: 0o600 })
    // The checks were before the device started, which can take minutes
    const port = await appiumStatus()
    signal.throwIfAborted()
    if (port !== 'free') return false
    const server = [install.main, 'server', '--address', APPIUM_HOST, '--port', `${appiumPort()}`]
    // By default it writes every request, and with it what the tests type
    server.push('--log-level', 'warn')
    const given = defaults ?? (onlyDevice && { 'appium:udid': onlyDevice })
    if (given) server.push('--default-capabilities', JSON.stringify(given))
    const child = spawn(node, ['--require', guard, ...server, '--config', config], {
      cwd: folder,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true
    })
    const started: OwnServer = { child, key, onlyDevice, defaults, listening: false }
    own = started
    // Only the end is kept, in memory: Appium's log can hold what a test types
    let log = ''
    const keep = (chunk: Buffer): void => {
      log += chunk.toString()
      if (log.includes(LISTENING)) started.listening = true
      log = log.slice(-LOG_TAIL)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    child.stdin.on('error', () => {})
    const ended = (reason: unknown): void => {
      if (own !== started) return
      own = null
      if (!child.stdin.writableEnded) safeWarn('Appium stopped by itself:', reason, log)
    }
    child.on('error', ended)
    child.on('exit', (code, exitSignal) => ended(code ?? exitSignal))
  }
  const server = own
  const deadline = Date.now() + startMs
  while (own === server && Date.now() < deadline) {
    if (server.listening && (await appiumStatus()) === 'appium' && own === server) return true
    try {
      await sleep(POLL_MS, undefined, { signal })
    } catch {
      break
    }
  }
  // Cancelled or too slow: not left half started
  if (own === server) await stopAppium()
  signal.throwIfAborted()
  return false
}
