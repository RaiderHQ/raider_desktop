import { chmod, mkdir, symlink, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import type { DeviceTools, RunTool } from '../../../src/main/handlers/mobile/tools'

/** An executable Node.js script (or any text) at `path` */
export async function program(path: string, body = ''): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `#!/usr/bin/env node\n${body}`)
  await chmod(path, 0o755)
  return path
}

/** A folder for PATH with this Node.js in it */
export async function nodeFolder(home: string): Promise<string> {
  const bin = join(home, 'bin')
  await mkdir(bin, { recursive: true })
  await symlink(process.execPath, join(bin, 'node'))
  return bin
}

/** An installed npm package, as far as finding it goes */
export async function installed(
  folder: string,
  name: string,
  { version = '3.9.1', main = '' }: { version?: string; main?: string } = {}
): Promise<string> {
  const at = join(folder, 'node_modules', name)
  await mkdir(at, { recursive: true })
  await writeFile(
    join(at, 'package.json'),
    JSON.stringify({ name, version, bin: { appium: './index.js' } })
  )
  await writeFile(join(at, 'index.js'), main)
  return join(at, 'index.js')
}

export const fakeTools = (
  home: string,
  run: RunTool,
  env: NodeJS.ProcessEnv = {}
): DeviceTools => ({
  run,
  env: { PATH: join(home, 'bin'), ...env },
  home,
  platform: 'darwin'
})
