import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const mockSafeExec = vi.fn()
vi.mock('../../src/main/utils/safeExec', () => ({
  safeExec: (...args: unknown[]) => mockSafeExec(...args)
}))

vi.mock('fix-path', () => ({
  default: vi.fn()
}))

const place = vi.hoisted(() => ({ folder: '' }))
vi.mock('../../src/main/handlers/ruby/packagesPlace', () => ({
  packagesPlace: vi.fn(async () => ({ rubyVersion: '3.4.12', folder: place.folder, shared: true }))
}))

import handler from '../../src/main/handlers/ruby/bundleInstall'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('bundleInstall handler', () => {
  it('returns success when bundle install succeeds', async () => {
    mockSafeExec.mockResolvedValue({ stdout: 'Bundle complete!', stderr: '', exitCode: 0 })

    const result = await handler('/project', 'ruby')

    expect(result.success).toBe(true)
    expect(result.output).toBe('Bundle complete!')
  })

  it('returns stderr as error when install fails with output', async () => {
    mockSafeExec.mockResolvedValue({
      stdout: '',
      stderr: 'Could not find gem ruby_raider',
      exitCode: 1
    })

    const result = await handler('/project', 'ruby')

    expect(result.success).toBe(false)
    expect(result.error).toBe('Could not find gem ruby_raider')
  })

  it('returns meaningful error when install fails with empty output', async () => {
    mockSafeExec.mockResolvedValue({ stdout: '', stderr: '', exitCode: 1 })

    const result = await handler('/project', 'ruby')

    expect(result.success).toBe(false)
    expect(result.error).toContain('Bundle install failed')
    expect(result.error).toContain('exit code 1')
    expect(result.error).toContain('manually')
  })

  it('returns timeout error when exitCode is null', async () => {
    mockSafeExec.mockResolvedValue({
      stdout: 'Fetching rspec',
      stderr: 'Command timed out after 120000ms',
      exitCode: null
    })

    const result = await handler('/project', 'ruby')

    expect(result.success).toBe(false)
    expect(result.error).toBe('it took longer than 2 minutes. Run the tests again to go on.')
  })

  it('returns error for empty projectPath', async () => {
    const result = await handler('', 'ruby')

    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid projectPath')
  })

  it('returns error for empty rubyCommand', async () => {
    const result = await handler('/project', '')

    expect(result.success).toBe(false)
    expect(result.error).toContain('Invalid rubyCommand')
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
      mockSafeExec.mockResolvedValue({ stdout: 'Fetching rake 13.0.6', stderr, exitCode })
      const result = await handler('/project', 'ruby')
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

    it('leaves a full disk and a folder that may not be read alone', async () => {
      const full = `There was an error while trying to write to \`${gems}\`. There was insufficient space remaining on the device.`
      expect(await errorOf(full, 31)).toBe(full)
      const read = `There was an error while trying to read from \`${gems}\`. It is likely that you need to grant read permissions for that path.`
      expect(await errorOf(read, 23)).toBe(read)
    })
  }
)
