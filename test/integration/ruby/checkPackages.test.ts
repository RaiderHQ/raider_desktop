// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const exec = vi.hoisted(() => vi.fn())
vi.mock('../../../src/main/utils/safeExec', () => ({ safeExec: exec }))
vi.mock('fix-path', () => ({ default: vi.fn() }))

import { checkPackages, type PackagesCheck } from '../../../src/main/handlers/ruby/checkPackages'
import { packagesPlace, packagesPlaceHandler } from '../../../src/main/handlers/ruby/packagesPlace'
import { appState } from '../../../src/main/handlers/appState'
import { rbenvPrefix } from '../../../src/main/utils/rubyCommand'

const RUBY_DIR = '/rubies/3.4.12/lib/ruby/gems/3.4.0'
// As Bundler 2.4, 2.6 and 4.0 say it
const LIST =
  'Could not find diff-lcs-1.6.2, rspec-3.13.2, ruby_raider-4.3.0 in locally installed gems'

type Out = { stdout?: string; stderr?: string; exitCode: number | null }
let project: string
let bundle: Out
let place: Out

const placeIs = (folder: string, own = RUBY_DIR): Out => ({
  stdout: `rvm says hello\nraider-place:${JSON.stringify(['3.4.12', folder, own])}\n`,
  exitCode: 0
})
const missing = (check: PackagesCheck): Extract<PackagesCheck, { state: 'missing' }>['missing'] => {
  if (check.state !== 'missing') throw new Error(`Expected missing, got ${check.state}`)
  return check.missing
}

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'packages-'))
  fs.writeFileSync(
    path.join(project, 'Gemfile'),
    "source 'https://rubygems.org'\ngem 'rspec'\ngem \"ruby_raider\", '~> 4.3'\n# gem 'old'\n"
  )
  bundle = { stderr: LIST, exitCode: 7 }
  place = placeIs(RUBY_DIR)
  exec.mockReset()
  exec.mockImplementation(async (command: string) => ({
    stdout: '',
    stderr: '',
    ...(command.includes('Bundler.definition.specs') ? bundle : place)
  }))
})
afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true })
  // Whatever it finds, a check never installs
  for (const [command] of exec.mock.calls) expect(command).not.toMatch(/\b(install|update)\b/)
})

describe('checkPackages', () => {
  it('is ready when everything is there, without asking Ruby where packages go', async () => {
    bundle = { stdout: 'Resolving dependencies...', exitCode: 0 }
    expect(await checkPackages(project, 'ruby')).toEqual({ state: 'ready' })
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it("names what is missing, the project's own packages first, and where it goes", async () => {
    expect(missing(await checkPackages(project, 'ruby'))).toMatchObject({
      names: ['rspec', 'ruby_raider', 'diff-lcs'],
      exact: true,
      place: { rubyVersion: '3.4.12', folder: RUBY_DIR, shared: true }
    })
  })

  it('names a package with a platform and dashes in its name', async () => {
    bundle = {
      stderr:
        'Could not find nokogiri-1.18.9-arm64-darwin, net-http-0.6.0 in locally installed gems',
      exitCode: 7
    }
    expect(missing(await checkPackages(project, 'ruby'))).toMatchObject({
      names: ['nokogiri', 'net-http'],
      exact: true
    })
  })

  it('names what is missing from several sources', async () => {
    bundle = {
      stderr:
        'Could not find rspec-3.13.2, diff-lcs-1.6.2 in locally installed gems nor ruby_raider-4.3.0 in https://example.com/a.git (at main@1234567)',
      exitCode: 7
    }
    expect(missing(await checkPackages(project, 'ruby'))).toMatchObject({
      names: ['rspec', 'ruby_raider', 'diff-lcs'],
      exact: true
    })
  })

  it.each([
    'Could not find rspec-3.13.2 in locally installed gems nor something else',
    'Could not find rspec-3.13.2, something else in locally installed gems',
    "Could not find gem 'rspec (~> 3.13)' in locally installed gems.",
    'The git source https://example.com/a.git is not yet checked out.',
    'Could not find compatible versions'
  ])("falls back to the Gemfile's packages when Bundler doesn't list them: %s", async (stderr) => {
    bundle = { stderr, exitCode: 7 }
    expect(missing(await checkPackages(project, 'ruby'))).toMatchObject({
      names: ['rspec', 'ruby_raider'],
      exact: false
    })
  })

  it.each([
    ['no Gemfile', 'Could not locate Gemfile', 10],
    ['another Ruby', 'Your Ruby version is 3.4.12, but your Gemfile specified 2.7.0', 18],
    ['a broken Gemfile', '[!] There was an error parsing `Gemfile`', 4],
    ['a Ruby error that sounds like it', 'Could not find rspec-3.13.2 in locally installed gems', 1]
  ])('%s is an error to show, not a question', async (_what, stderr, exitCode) => {
    bundle = { stderr, exitCode }
    expect(await checkPackages(project, 'ruby')).toEqual({ state: 'failed', error: stderr })
  })

  it('gives a slow check two minutes, and then says so in plain words', async () => {
    bundle = { stderr: 'Command timed out after 120000ms', exitCode: null }
    expect(await checkPackages(project, 'ruby')).toEqual({
      state: 'failed',
      error: 'it took longer than 2 minutes. Run the tests again.'
    })
    expect(exec.mock.calls[0][1]).toMatchObject({ timeout: 120_000 })
  })

  it('still asks when Ruby does not say where packages go', async () => {
    place = { exitCode: 1 }
    expect(missing(await checkPackages(project, 'ruby')).place).toBeNull()
  })

  it('the key is the same for the same answer, and another one for other packages or places', async () => {
    const key = async (): Promise<string> => missing(await checkPackages(project, 'ruby')).key
    const first = await key()
    expect(await key()).toBe(first)

    place = placeIs('/elsewhere')
    expect(await key()).not.toBe(first)
    place = placeIs(RUBY_DIR)

    bundle = { stderr: LIST.replace('4.3.0', '4.4.0'), exitCode: 7 }
    expect(await key()).not.toBe(first)
    bundle = { stderr: LIST, exitCode: 7 }

    fs.appendFileSync(path.join(project, 'Gemfile'), "gem 'watir'\n")
    expect(await key()).not.toBe(first)
  })
})

describe('packagesPlace', () => {
  it("a folder set for the project's packages is not the shared one", async () => {
    place = placeIs('/work/shop/vendor/bundle/ruby/3.4.0')
    expect(await packagesPlace('ruby', project)).toEqual({
      rubyVersion: '3.4.12',
      folder: '/work/shop/vendor/bundle/ruby/3.4.0',
      shared: false
    })
    expect(exec.mock.calls[0][1]).toMatchObject({ cwd: project })
  })

  it('without a project it asks where gem install puts packages', async () => {
    expect(await packagesPlace('ruby')).toMatchObject({ folder: RUBY_DIR, shared: true })
    expect(exec.mock.calls[0][0]).not.toContain('Bundler')
  })

  // `gem install` turns to the user's own folder then; `bundle install` never does
  it("without a project it names the user's own folder when Ruby's can't be written", async () => {
    await packagesPlace('ruby')
    await packagesPlace('ruby', project)
    const [gem, bundler] = exec.mock.calls.map(([command]) => command as string)
    expect(gem).toContain('Gem.default_user_install')
    expect(bundler).not.toContain('user_install')

    place = placeIs('/home/me/.gem/ruby/3.4.0', '/home/me/.gem/ruby/3.4.0')
    expect(await packagesPlace('ruby')).toMatchObject({
      folder: '/home/me/.gem/ruby/3.4.0',
      shared: true
    })
  })

  it('runs nothing for a command that is not a Ruby', async () => {
    expect(await packagesPlace('ruby; rm -rf /', project)).toBeNull()
    expect(exec).not.toHaveBeenCalled()
  })

  it('answers null for an answer it cannot read', async () => {
    place = { stdout: 'raider-place:nope', exitCode: 0 }
    expect(await packagesPlace('ruby')).toBeNull()
  })
})

describe('get-packages-place', () => {
  afterEach(() => {
    appState.projectPath = null
  })

  it("takes the open project's folder from main, never from the window", async () => {
    expect(await packagesPlaceHandler('ruby', true)).toBeNull()
    expect(exec).not.toHaveBeenCalled()
    appState.projectPath = project
    expect(await packagesPlaceHandler('ruby', true)).toMatchObject({ shared: true })
    expect(exec.mock.calls[0][1]).toMatchObject({ cwd: project })
  })

  it.each([
    ['', 'ruby '],
    ['ruby', 'ruby '],
    [rbenvPrefix('3.4.12'), `${rbenvPrefix('3.4.12')} ruby `]
  ])('takes what the Ruby check answers: %j', async (command, start) => {
    expect(await packagesPlaceHandler(command, false)).toMatchObject({ folder: RUBY_DIR })
    expect(exec.mock.calls[0][0].startsWith(`${start}-rjson`)).toBe(true)
  })

  it.each(['; rm -rf / ;', null, 3])('runs nothing for %j', async (command) => {
    expect(await packagesPlaceHandler(command, false)).toBeNull()
    expect(exec).not.toHaveBeenCalled()
  })
})
