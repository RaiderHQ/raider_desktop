// Apple's tool for real iPhones. It gives JSON only into a file.

import { mkdtemp, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { systemProgram, type DeviceTools, type RunOptions } from '../tools'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The value at `path` in parsed JSON; undefined when something on the way isn't there */
export const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((now, key) => (isRecord(now) ? now[key] : undefined), value)

export const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Runs `devicectl` and gives its `result`; throws when it fails */
export async function devicectl(
  tools: DeviceTools,
  args: string[],
  options?: RunOptions
): Promise<unknown> {
  const folder = await mkdtemp(join(tmpdir(), 'raider-devicectl-'))
  try {
    const file = join(folder, 'answer.json')
    const command = ['devicectl', ...args, '--json-output', file]
    await tools.run(systemProgram('xcrun'), command, options)
    return at(JSON.parse(await readFile(file, 'utf-8')), 'result')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
