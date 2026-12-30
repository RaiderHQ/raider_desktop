// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createServer, type Server } from 'node:net'
import os from 'node:os'
import path from 'node:path'

vi.mock('fix-path', () => ({ default: vi.fn() }))

import { checkPackages } from '../../../src/main/handlers/ruby/checkPackages'

// The real Bundler, in folders of the test's own. The "installed" gems are only their
// specifications, so nothing is ever installed, not even there.
const ruby = ((): string | null => {
  try {
    return execFileSync('ruby', ['-e', "require 'bundler'; print RbConfig.ruby"]).toString()
  } catch {
    return null
  }
})()

let root: string
let project: string
let proxy: Server
let connections: number

const write = (rel: string, text: string): void => {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const spec = (name: string, version: string, needs?: string): string =>
  `Gem::Specification.new do |s|\n  s.name = '${name}'\n  s.version = '${version}'\n  s.summary = 'x'\n  s.authors = ['x']\n${needs ? `  s.add_dependency '${needs}'\n` : ''}end\n`
const installed = (name: string, version: string, needs?: string): void => {
  fs.mkdirSync(path.join(root, 'gems', 'gems', `${name}-${version}`), { recursive: true })
  write(`gems/specifications/${name}-${version}.gemspec`, spec(name, version, needs))
}
const gemfile = (text: string): void =>
  write('shop/Gemfile', `source 'https://rubygems.org'\n${text}\n`)
const LOCK =
  'GEM\n  remote: https://rubygems.org/\n  specs:\n    aa (1.0.0)\n      bb\n    bb (1.0.0)\n\nPLATFORMS\n  ruby\n\nDEPENDENCIES\n  aa\n'

/** A Gemfile with a git gem, in a real repository, that LOCK lacks */
const gemAheadInGit = (): void => {
  write('gg/gg.gemspec', spec('gg', '1.0.0'))
  const git = (...args: string[]): Buffer =>
    execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...args], {
      cwd: path.join(root, 'gg'),
      stdio: 'pipe'
    })
  git('init', '-q')
  git('add', '.')
  git('commit', '-qm', 'x')
  gemfile(`gem 'aa'\ngem 'gg', git: 'file://${path.join(root, 'gg')}'`)
}

/** Every file and folder there is, with what is in it */
const everything = (): Record<string, string> =>
  Object.fromEntries(
    (fs.readdirSync(root, { recursive: true }) as string[]).sort().map((rel) => {
      const file = path.join(root, rel)
      return [rel, fs.statSync(file).isFile() ? fs.readFileSync(file, 'latin1') : '']
    })
  )

/** What the check says, having changed nothing and asked nobody else */
const check = async (): ReturnType<typeof checkPackages> => {
  const before = everything()
  const answer = await checkPackages(project, ruby!)
  expect(everything()).toEqual(before)
  expect(connections).toBe(0)
  return answer
}

describe.skipIf(!ruby)('the check of the packages, with the real Bundler', () => {
  beforeEach(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'local-check-')))
    project = path.join(root, 'shop')
    for (const dir of ['shop', 'gems', 'home']) fs.mkdirSync(path.join(root, dir))
    connections = 0
    proxy = createServer((socket) => {
      connections++
      socket.destroy()
    })
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    const { port } = proxy.address() as { port: number }
    for (const name of ['GEM_HOME', 'GEM_PATH']) vi.stubEnv(name, path.join(root, 'gems'))
    for (const name of ['HOME', 'BUNDLE_USER_HOME']) vi.stubEnv(name, path.join(root, 'home'))
    for (const name of ['http_proxy', 'https_proxy']) vi.stubEnv(name, `http://127.0.0.1:${port}`)
    for (const name of ['BUNDLE_PATH', 'BUNDLE_GEMFILE', 'BUNDLE_APP_CONFIG', 'RUBYOPT'])
      vi.stubEnv(name, undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    proxy.close()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('asks in a new project without a Gemfile.lock, and writes none', async () => {
    gemfile("gem 'aa'\ngem 'bb'")
    const asked = await check()
    // After the yes the same answer comes again, so the yes still fits it
    expect(await check()).toEqual(asked)
    expect(asked).toMatchObject({
      state: 'missing',
      missing: { names: ['aa', 'bb'], exact: false, place: { folder: path.join(root, 'gems') } }
    })
  })

  it('has nothing to ask there when all is installed', async () => {
    gemfile("gem 'aa'")
    installed('aa', '1.0.0', 'bb')
    installed('bb', '1.0.0')
    expect(await check()).toEqual({ state: 'ready' })
  })

  it.each([
    ['only an older version is installed', "gem 'aa', '~> 2.0'"],
    ['a package that another one needs is not installed', "gem 'aa'"]
  ])('asks there when %s', async (_what, line) => {
    gemfile(line)
    installed('aa', '1.0.0', 'bb')
    expect(await check()).toMatchObject({ state: 'missing', missing: { names: ['aa'] } })
  })

  it('names exactly what is missing from the Gemfile.lock', async () => {
    gemfile("gem 'aa'")
    write('shop/Gemfile.lock', LOCK)
    installed('aa', '1.0.0', 'bb')
    expect(await check()).toMatchObject({
      state: 'missing',
      missing: { names: ['bb'], exact: true }
    })
  })

  // `bundle check` clones it, rewrites Gemfile.lock and finds everything there
  it('asks about a git gem that the Gemfile.lock lacks, and clones nothing', async () => {
    gemAheadInGit()
    write('shop/Gemfile.lock', LOCK)
    installed('aa', '1.0.0', 'bb')
    installed('bb', '1.0.0')
    expect(await check()).toMatchObject({
      state: 'missing',
      missing: { names: ['aa', 'gg'], exact: false }
    })
  })

  // Only the lock counts then, so an install can't help
  it('shows an error for such a git gem in a frozen project, and clones nothing', async () => {
    gemAheadInGit()
    write('shop/Gemfile.lock', LOCK)
    write('shop/.bundle/config', '---\nBUNDLE_FROZEN: "true"\n')
    installed('aa', '1.0.0', 'bb')
    installed('bb', '1.0.0')
    expect(await check()).toEqual({ state: 'failed', error: expect.stringContaining('gg') })
  })

  it.each([
    ['ready', ['aa', 'bb']],
    ['missing', ['aa']]
  ])('a frozen project whose lock fits is %s as any other', async (state, there) => {
    gemfile("gem 'aa'")
    write('shop/Gemfile.lock', LOCK)
    write('shop/.bundle/config', '---\nBUNDLE_FROZEN: "true"\n')
    for (const name of there) installed(name, '1.0.0', name === 'aa' ? 'bb' : undefined)
    expect(await check()).toMatchObject({ state })
  })

  it('names what is missing from every source', async () => {
    gemfile("gem 'aa'\nsource 'https://gems.example.com' do\n  gem 'cc'\nend")
    write(
      'shop/Gemfile.lock',
      LOCK.replace(
        '\nPLATFORMS',
        '\nGEM\n  remote: https://gems.example.com/\n  specs:\n    cc (1.0.0)\n\nPLATFORMS'
      ).replace('  aa\n', '  aa\n  cc!\n')
    )
    expect(await check()).toMatchObject({
      state: 'missing',
      missing: { names: ['aa', 'cc', 'bb'], exact: true }
    })
  })

  it('has nothing to ask when the Gemfile is ahead of the lock and all is installed', async () => {
    gemfile("gem 'aa'\ngem 'cc'")
    write('shop/Gemfile.lock', LOCK)
    installed('aa', '1.0.0', 'bb')
    installed('bb', '1.0.0')
    installed('cc', '1.0.0')
    expect(await check()).toEqual({ state: 'ready' })
  })

  it("looks at the Gemfile that the project's settings name", async () => {
    gemfile("gem 'aa'")
    write('shop/ci/Gemfile', '')
    write('shop/.bundle/config', '---\nBUNDLE_GEMFILE: "ci/Gemfile"\n')
    expect(await check()).toEqual({ state: 'ready' })
  })

  it.each([
    ['another Ruby', "ruby '2.7.0'", 'your Gemfile specified 2.7.0'],
    ['a broken Gemfile', 'gem (', 'error parsing `Gemfile`'],
    ['a Gemfile that raises', "raise 'Oh'", 'Oh']
  ])('%s is an error to show, not a question', async (_what, line, error) => {
    gemfile(line)
    expect(await check()).toEqual({ state: 'failed', error: expect.stringContaining(error) })
  })
})
