import { spawn, spawnSync, type ChildProcess } from 'child_process'
import { descendantPids, freshKillTargets, signalPid } from '../run/processTree'

const isGone = (child: ChildProcess): boolean =>
  child.pid === undefined || child.exitCode !== null || child.signalCode !== null

/** Signals a detached child's process group; the child alone when that fails */
function signalGroup(child: ChildProcess, signal: 'SIGTERM' | 'SIGKILL'): void {
  try {
    process.kill(-child.pid!, signal)
  } catch {
    child.kill(signal)
  }
}

/** SIGKILLs a detached child and everything below it at once. Synchronous, for quitting. */
export function killTree(child: ChildProcess, known: number[] = []): void {
  if (isGone(child)) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'])
    return
  }
  const targets = freshKillTargets(child.pid!, known)
  signalGroup(child, 'SIGKILL')
  for (const target of targets) signalPid(target, 'SIGKILL')
}

/** Resolves once the child has exited; `graceMs` later it is killed with its whole tree */
export async function exited(child: ChildProcess, graceMs: number): Promise<void> {
  if (isGone(child)) return
  const known = process.platform === 'win32' ? [] : descendantPids(child.pid!)
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  const timer = setTimeout(() => killTree(child, known), graceMs)
  await gone
  clearTimeout(timer)
}

/** Stops a detached child and its tree: SIGTERM first, SIGKILL after the grace period */
export function stopTree(child: ChildProcess, graceMs = 5000): Promise<void> {
  if (isGone(child)) return Promise.resolve()
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']).on('error', () => child.kill())
    return exited(child, graceMs)
  }
  const gone = exited(child, graceMs)
  signalGroup(child, 'SIGTERM')
  return gone
}
