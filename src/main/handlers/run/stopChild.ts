import { spawn, type ChildProcess } from 'node:child_process'
import { descendantProcesses, freshKillTargets, signalPid } from './processTree'

// Both are for a child that was spawned detached on POSIX, so that it leads its own process group.

/** Signals the child's process group; false when that failed and the child alone was signalled. */
function signalGroup(child: ChildProcess, signal: 'SIGINT' | 'SIGKILL'): boolean {
  const pid = child.pid
  if (pid === undefined) return false
  if (process.platform === 'win32') {
    // No graceful stop on Windows: kill the whole tree at once
    spawn('taskkill', ['/pid', String(pid), '/T', '/F']).on('error', () => {})
    return true
  }
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    try {
      child.kill(signal)
    } catch {
      // already gone
    }
    return false
  }
}

/**
 * What Ctrl-C does: SIGINT to the process group, and to descendants in other groups
 * (chromedriver). Returns the descendants, for a killTree when that wasn't enough. On Windows
 * the whole tree is killed at once, and nothing is left for later.
 */
export function interruptTree(child: ChildProcess): number[] {
  const pid = child.pid
  const tree = pid === undefined || process.platform === 'win32' ? [] : descendantProcesses(pid)
  const grouped = signalGroup(child, 'SIGINT')
  // Processes in the group already got it: a second SIGINT makes RSpec exit! at once
  for (const p of tree) if (!grouped || p.pgid !== pid) signalPid(p.pid, 'SIGINT')
  return tree.map((p) => p.pid)
}

/**
 * SIGKILLs the child's process group and every process below it, plus `known` pids that are
 * still inside its tree (see killTargets). Walked before the group dies.
 */
export function killTree(child: ChildProcess, known: number[] = []): void {
  const pid = child.pid
  if (pid === undefined) return
  const targets = process.platform === 'win32' ? [] : freshKillTargets(pid, known)
  signalGroup(child, 'SIGKILL')
  for (const p of targets) signalPid(p, 'SIGKILL')
}
