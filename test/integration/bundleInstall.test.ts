// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('fix-path', () => ({
  default: vi.fn()
}))

const place = vi.hoisted(() => ({ folder: '' }))
vi.mock('../../src/main/handlers/ruby/packagesPlace', () => ({
  packagesPlace: vi.fn(async () => ({ rubyVersion: '3.4.12', folder: place.folder, shared: true }))
}))

import handler, { type InstallWatch } from '../../src/main/handlers/ruby/bundleInstall'
import { interruptTree, killTree } from '../../src/main/handlers/run/stopChild'
import { shellQuote } from '../../src/main/utils/shellCommand'

let project: string

/** A stand-in for Ruby, which only runs this */
const ruby = (code: string): string => {
  const file = path.join(project, 'ruby.cjs')
  fs.writeFileSync(file, code)
  return `${shellQuote(process.execPath)} ${shellQuote(file)}`
}
const prints = (stdout: string, stderr: string, exitCode: number): string =>
  ruby(
    `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${exitCode}`
  )

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-install-project-'))
})
afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true })
})

describe('bundleInstall handler', () => {
  it('installs in the project and returns what was printed', async () => {
    const result = await handler(
      project,
      ruby('console.log(process.cwd(), ...process.argv.slice(2))')
    )
    expect(result).toEqual({
      success: true,
      output: `${fs.realpathSync(project)} -S bundle install`
    })
  })

  it('returns stderr as error when install fails with output', async () => {
    const result = await handler(project, prints('', 'Could not find gem ruby_raider', 1))
    expect(result.success).toBe(false)
    expect(result.error).toBe('Could not find gem ruby_raider')
  })

  it('returns meaningful error when install fails with empty output', async () => {
    const result = await handler(project, prints('', '', 1))
    expect(result.success).toBe(false)
    expect(result.error).toContain('Bundle install failed')
    expect(result.error).toContain('exit code 1')
    expect(result.error).toContain('manually')
  })

  it('returns error for empty projectPath', async () => {
    const result = await handler('', 'ruby')
    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid projectPath')
  })

  it('returns error for empty rubyCommand', async () => {
    const result = await handler(project, '')
    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid rubyCommand')
  })
})

describe('stopping an install', () => {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  const pids = (): number[] => {
    try {
      const text = fs.readFileSync(path.join(project, 'pids'), 'utf8')
      return text.endsWith('\n') ? text.trim().split(' ').map(Number) : []
    } catch {
      return []
    }
  }
  /** An install that never ends, with a compiler below it; both note a Ctrl-C and may ignore it */
  const endless = (ignoresCtrlC: boolean): string => {
    const code = `process.on('SIGINT', () => { require('fs').appendFileSync('interrupted', 'x'); ${ignoresCtrlC ? '' : 'process.exit(1)'} }); setInterval(() => {}, 1000);`
    return ruby(
      `${code} const child = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(code + " process.stdout.write('ready')")}], { stdio: ['ignore', 'pipe', 'inherit'] });
       child.stdout.on('data', () => require('fs').writeFileSync('pids', process.pid + ' ' + child.pid + '\\n'))`
    )
  }
  /** A process that has ended stays in the list until the system has collected it */
  const gone = (): Promise<void> =>
    vi.waitFor(() => expect(pids().some(alive)).toBe(false), { timeout: 2000 })
  let stopped = false
  beforeEach(() => {
    stopped = false
  })
  const started = async (
    rubyCommand: string,
    timeoutMs?: number
  ): Promise<{ child: ChildProcess; result: ReturnType<typeof handler> }> => {
    let child!: ChildProcess
    const watch: InstallWatch = { cancelled: () => stopped, started: (c) => void (child = c) }
    const result = handler(project, rubyCommand, watch, timeoutMs)
    await vi.waitFor(() => expect(pids()).toHaveLength(2), 5000)
    return { child, result }
  }

  it('does not start one that was cancelled before', async () => {
    const watch = { cancelled: (): boolean => true, started: vi.fn() }
    const result = await handler(project, ruby("require('fs').writeFileSync('ran', '')"), watch)
    expect(result.success).toBe(false)
    expect(watch.started).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(project, 'ran'))).toBe(false)
  })

  it('hands over a process that can be stopped with all below it', async () => {
    const { child, result } = await started(endless(false))
    interruptTree(child)
    expect((await result).success).toBe(false)
    await gone()
  })

  it.skipIf(process.platform === 'win32')('is killed when Ctrl-C does not end it', async () => {
    const { child, result } = await started(endless(true))
    const known = interruptTree(child)
    await vi.waitFor(() =>
      expect(fs.readFileSync(path.join(project, 'interrupted'), 'utf8')).toBe('xx')
    )
    expect(pids().every(alive)).toBe(true)
    killTree(child, known)
    expect((await result).success).toBe(false)
    await gone()
  })

  // What Bundler 2.4.19, 2.6.9 and 4.0.20 print about a package file that was cut off
  it('explains a damaged download, but only after an install that was stopped', async () => {
    const cache = '/Users/maria/my gems/ruby/3.2.0/cache'
    const says = [
      `Exception while verifying ${cache}/chunky_png-1.4.0.gem\n--- ERROR REPORT TEMPLATE ---\n\nNoMethodError: undefined method \`size' for nil:NilClass\n`,
      `--- ERROR REPORT TEMPLATE ---\n\n\`\`\`\nGem::Package::FormatError: package metadata is missing in ${cache}/chunky_png-1.4.0.gem\n`
    ]
    const sentence = `the last installation was stopped, so a downloaded file may be damaged. Run the tests again. If it still fails, ask someone to empty this folder: ${cache}.`
    const errorOf = async (stderr: string): Promise<string | undefined> =>
      (await handler(project, prints('', stderr, 1))).error
    for (const said of says) expect(await errorOf(said)).toBe(said.trim())

    const { child, result } = await started(endless(false))
    stopped = true
    interruptTree(child)
    await result
    for (const said of says) expect(await errorOf(said)).toBe(sentence)
    // Any other failure is still told as it is
    expect(await errorOf('Could not reach host rubygems.org.')).toBe(
      'Could not reach host rubygems.org.'
    )
    // Once an install went through, a later one has another reason
    await handler(project, prints('Bundle complete!', '', 0))
    expect(await errorOf(says[0])).toBe(says[0].trim())
  })

  it('does not go on behind the message that it took too long', async () => {
    const { result } = await started(endless(false), 1500)
    expect((await result).error).toBe(
      'it took longer than 20 minutes. Run the tests again to go on.'
    )
    await gone()
  })
})

// The words of Bundler 2.4.19, 2.6.9, 4.0.20 and 4.0.23, wrapped as they print them
describe.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a package folder that must not be written',
  () => {
    let root: string
    let gems: string

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle install-'))
      gems = path.join(root, 'gems')
      fs.mkdirSync(path.join(gems, 'cache'), { recursive: true })
      place.folder = gems
    })
    afterEach(() => {
      for (const folder of [gems, path.join(gems, 'cache')]) fs.chmodSync(folder, 0o755)
      fs.rmSync(root, { recursive: true, force: true })
    })

    const lock = (...folders: string[]): void => folders.forEach((f) => fs.chmodSync(f, 0o555))
    const errorOf = async (stderr: string, exitCode = 5): Promise<string | undefined> => {
      const result = await handler(project, prints('Fetching rake 13.0.6', stderr, exitCode))
      expect(result.success).toBe(false)
      return result.error
    }
    const sentence = (folder: string): string =>
      `it isn't allowed to write to ${folder}. Give your user account permission to change that folder and everything in it, or ask whoever looks after this computer. Then run the tests again.`

    it('names the folder instead of the retries', async () => {
      lock(path.join(gems, 'cache'), gems)
      const file = path.join(gems, 'cache', 'rake-13.0.6.gem')
      expect(
        await errorOf(
          `Retrying download gem from https://rubygems.org/ due to error (2/4): Bundler::PermissionError There was an error while trying to write to \`${file}\`. It is likely that you need to grant write permissions for that path.\n` +
            `Bundler::PermissionError: There was an error while trying to write to\n\`${file}\`.\nIt is likely that you need to grant write permissions for that path.\n  /rubies/bundler/shared_helpers.rb:105:in\n\`rescue in filesystem_access'\n`
        )
      ).toBe(sentence(gems))
    })

    it('names the folder above one that could not be made, also when its name was wrapped', async () => {
      lock(gems)
      place.folder = path.join(gems, 'ruby', '3.4.0')
      const wrapped = path.join(gems, 'ruby', '3.4.0').replace(' ', '\n')
      expect(
        await errorOf(
          `There was an error while trying to create\n\`${wrapped}\`.\nIt is likely that you need to grant executable permissions for all parent\ndirectories and write permissions for\n\`${path.join(gems, 'ruby')}\`.\n`,
          23
        )
      ).toBe(sentence(gems))
    })

    it('names only the part that is locked when the rest is not', async () => {
      const cache = path.join(gems, 'cache')
      lock(cache)
      expect(
        await errorOf(
          `Bundler::PermissionError: There was an error while trying to write to\n\`${cache}/rake-13.0.6.gem\`.\nFile system is read-only.\n`
        )
      ).toBe(sentence(cache))
    })

    it('understands what RubyGems and the system say too', async () => {
      lock(gems)
      expect(
        await errorOf(
          `Gem::FilePermissionError: You don't have write permissions for the ${gems}\ndirectory.\n`
        )
      ).toBe(sentence(gems))
      expect(await errorOf(`Errno::EACCES: Permission denied @ dir_s_mkdir - ${gems}/gems\n`)).toBe(
        sentence(gems)
      )
    })

    it('shows what the system said when the folder can be written after all', async () => {
      const said = `Errno::EACCES: Permission denied @ rb_sysopen - ${gems}/gems/a.rb`
      expect(await errorOf(said)).toBe(said)
    })

    it('calls a file a file', async () => {
      const file = path.join(gems, 'cache', 'rake-13.0.6.gem')
      fs.writeFileSync(file, '', { mode: 0o444 })
      expect(await errorOf(`Errno::EACCES: Permission denied @ rb_sysopen - ${file}\n`)).toBe(
        `it isn't allowed to write to ${file}. Give your user account permission to change that file, or ask whoever looks after this computer. Then run the tests again.`
      )
    })

    it('leaves a full disk and a folder that may not be read alone', async () => {
      const full = `There was an error while trying to write to \`${gems}\`. There was insufficient space remaining on the device.`
      expect(await errorOf(full, 31)).toBe(full)
      const read = `There was an error while trying to read from \`${gems}\`. It is likely that you need to grant read permissions for that path.`
      expect(await errorOf(read, 23)).toBe(read)
    })
  }
)
