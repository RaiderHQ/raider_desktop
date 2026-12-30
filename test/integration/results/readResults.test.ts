// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('electron', () => ({ BrowserWindow: class {}, app: { getPath: (): string => '/' } }))

import { appState } from '../../../src/main/handlers/appState'
import { hideInTrace, readResultsHandler } from '../../../src/main/handlers/results/readResults'
import { outputMask } from '../../../src/main/handlers/run/outputMask'
import type { SentTraceIndex } from '../../../src/shared/types/raiderTrace'
import type { Test } from '../../../src/shared/types/test'

// What a real `rspec --force-color` said (3.13), with elements that only have a value and a text
import coloured from '../../fixtures/coloured-rspec.json'

const HIDDEN = '(hidden, because it could be a password)'
const SPEC = [
  "it 'logs in' do",
  "  shown = find(id: 'x').attribute('value')",
  "  expect(shown).to eq('nope')",
  "  expect(page.title).to eq('Shop')",
  "  expect(find(id: 'x')['value']).to eq('Shop')",
  'end'
].join('\n')
const LATER = '2999-01-01T00:00:00Z'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'read-results-'))
  appState.projectPath = root
  await mkdir(join(root, 'spec'))
  await mkdir(join(root, 'raider-results'))
  await writeFile(join(root, 'spec/login_spec.rb'), SPEC)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  appState.tests.clear()
  await rm(root, { recursive: true, force: true })
})

const got = (wanted: string, value = 'hunter2'): string => `expected: "${wanted}"\n got: "${value}"`

const said = async (message: string, frame: string, finished = LATER): Promise<string> => {
  const file = join(root, 'raider-results/run.json')
  const failure = { message, backtrace: [frame] }
  const results = [{ file_path: './spec/login_spec.rb', failure }, { full_name: 'ok' }, null]
  await writeFile(file, JSON.stringify({ run: { finished_at: finished }, results }))
  const read = await readResultsHandler({} as IpcMainInvokeEvent, file)
  return JSON.parse(read.data!).results[0].failure.message
}

describe('readResultsHandler', () => {
  it('hides only the value, by the line that failed', async () => {
    expect(await said(got('nope'), "./spec/login_spec.rb:3:in 'x'")).toBe(got('nope', HIDDEN))
    expect(await said(got('nope'), `${root}/spec/login_spec.rb:3`)).toBe(got('nope', HIDDEN))
    expect(await said(got('Shop'), './spec/login_spec.rb:4')).toBe(got('Shop'))
    expect(await said(got('nope'), './spec/gone_spec.rb:3')).toBe(got('nope'))
  })

  it('goes by the text a check wants once the file changed after the run', async () => {
    const before = '2020-01-01T00:00:00Z'
    const at = './spec/login_spec.rb:4'
    expect(await said(got('nope'), at, before)).toBe(got('nope', HIDDEN))
    expect(await said(got('Other'), at, before)).toBe(got('Other'))
  })

  describe('a check on several lines', () => {
    const LINES = [
      'expect(login.password_field.attribute("value"))',
      "  .to eq('one')",
      'expect(',
      '  login.password',
      ").to eq('two')",
      'expect(login.password).to eq(',
      "  'three'",
      ')',
      "expect(login.email_field['value'])",
      "  .to eq('four')",
      'expect(login.password).to eq("(")',
      "check_title('five')",
      "expect(login.password).to eq('six')",
      'expect(page.title)',
      "  .to eq('seven')"
    ]

    it.each([
      ['one', 2, true],
      ['one', 1, true],
      ['two', 5, true],
      ['three', 7, true],
      ['four', 10, false],
      ['five', 12, false],
      ['seven', 15, false]
    ])('%s, at line %i', async (wanted, line, hides) => {
      // Windows line ends too
      for (const end of ['\n', '\r\n']) {
        await writeFile(join(root, 'spec/login_spec.rb'), LINES.join(end))
        const shown = got(wanted, hides ? HIDDEN : 'hunter2')
        const frame = `./spec/login_spec.rb:${line}`
        expect(await said(got(wanted), frame)).toBe(shown)
        // Changed since the run, so the line says nothing
        expect(await said(got(wanted), './spec/login_spec.rb:1', '2020-01-01T00:00:00Z')).toBe(
          shown
        )
      }
    })
  })

  it('reads no code outside the project', async () => {
    const other = await mkdtemp(join(tmpdir(), 'other-'))
    await writeFile(join(other, 'a.rb'), 'expect(password).to eq("x")')
    await symlink(other, join(root, 'linked'))
    for (const frame of [`${other}/a.rb:1`, './linked/a.rb:1'])
      expect(await said(got('x'), frame)).toBe(got('x'))
    await rm(other, { recursive: true })
  })

  describe('in colour', () => {
    const { attributes, 'several lines': severalLines, 'one line': oneLine } = coloured.messages
    beforeEach(() => writeFile(join(root, 'spec/login_spec.rb'), coloured.code))

    it.each([
      ['attributes', attributes, 4],
      ['a text of several lines', severalLines, 7],
      ['a text of one line', oneLine, 10]
    ])('hides what a check of %s found', async (_what, message, line) => {
      // Also when only what it wants tells which check it was
      for (const finished of [LATER, '2020-01-01T00:00:00Z']) {
        const shown = await said(message, `./spec/login_spec.rb:${line}`, finished)
        expect(shown).not.toContain('hunter2')
        expect(shown).toContain(HIDDEN)
        expect(shown).toContain('nope')
        expect(shown).not.toContain('\u001b')
      }
    })

    it('finds a password of the environment with a colour in it', async () => {
      vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
      const message = 'a \u001b[1;31mFrom\u001b[0m-e\u001b[32mnv-1\u001b[0m b'
      expect(await said(message, './spec/login_spec.rb:1')).toBe(`a ${HIDDEN} b`)
    })

    it('is without them for a recorded test too, whose steps are asked later', async () => {
      const test = { id: 't', ownership: 'recorded', file: 'spec/login_spec.rb' }
      appState.tests.set('t', test as unknown as Test)
      expect(await said('expected: \u001b[32m"a"\u001b[0m', './spec/login_spec.rb:3')).toBe(
        'expected: "a"'
      )
    })
  })

  it('leaves a recorded test to what its steps tell', async () => {
    const test = { id: 't', ownership: 'recorded', file: 'spec/login_spec.rb' }
    appState.tests.set('t', test as unknown as Test)
    expect(await said(got('nope'), './spec/login_spec.rb:3')).toBe(got('nope'))
  })

  it('hides passwords of the environment, but no paths, settings or ordinary words', async () => {
    vi.stubEnv('RAIDER_SECRET_1', 'admin')
    vi.stubEnv('RAIDER_SECRET_2', '/From"env-1')
    vi.stubEnv('SHOP_PASSWORD', 'Shop-env-1')
    vi.stubEnv('PWD', 'C1/projects')
    vi.stubEnv('OLDPWD', 'C2/projects')
    vi.stubEnv('PASSWORD_STORE_DIR', 'C3/projects')
    vi.stubEnv('KEEPER_PASSWORD', '/Users/me/keeper')
    vi.stubEnv('TEST_PASSWORD', 'strict')
    const line = './spec/login_spec.rb:4'
    expect(await said('a /From\\"env-1 /From"env-1 b Shop-env-1 "admin"', line)).toBe(
      `a ${HIDDEN} ${HIDDEN} b ${HIDDEN} "${HIDDEN}"`
    )
    const ordinary =
      'administrator type="admin" C1/projects C2/projects C3/projects /Users/me/keeper "strict"'
    expect(await said(ordinary, line)).toBe(ordinary)
  })

  it('hides nothing for a password that stands in the code', async () => {
    await writeFile(
      join(root, 'spec/login_spec.rb'),
      "PASSWORD_FIELD = '#user_password'\nWRONG_PASSWORD = 'Wrong password, try again'"
    )
    for (const message of ['Unable to locate element: #user_password', 'Wrong password, try again'])
      expect(await said(message, './spec/login_spec.rb:1')).toBe(message)
  })

  it('says why it could not read', async () => {
    const file = join(root, 'raider-results/run.json')
    await writeFile(file, '{')
    expect(await readResultsHandler({} as IpcMainInvokeEvent, file)).toMatchObject({
      success: false,
      error: expect.stringContaining('JSON')
    })
  })
})

it('hideInTrace knows messages in colour', async () => {
  await writeFile(join(root, 'spec/login_spec.rb'), coloured.code)
  vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
  const messages = [...Object.values(coloured.messages), 'From\u001b[0m-env-1']
  const index = {
    test: { identifier: 'spec/login_spec.rb[1:1]' },
    steps: messages.map((message) => ({ error: { className: 'E', message } }))
  } as unknown as SentTraceIndex
  const all = async (): Promise<string[]> =>
    (await hideInTrace(index)).steps.map(({ error }) => error!.message)
  for (const message of await all()) {
    expect(message).toContain(HIDDEN)
    for (const gone of ['hunter2', 'env-1', '\u001b']) expect(message).not.toContain(gone)
  }
  const test = { id: 't', ownership: 'recorded', file: 'spec/login_spec.rb' }
  appState.tests.set('t', test as unknown as Test)
  const recorded = (await all()).join()
  expect(recorded).not.toContain('\u001b')
  // What its steps tell decides about these
  expect(recorded).toContain('got: "hunter2"')
  expect(recorded).toContain('From-env-1')
})

it('hideInTrace goes by the text that a check in the file of the test wants', async () => {
  vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
  const shown = async (message: string): Promise<unknown> => {
    const index = {
      test: { identifier: 'spec/login_spec.rb[1:1]' },
      steps: [{ error: null }, { error: { className: 'E', message } }]
    } as unknown as SentTraceIndex
    return (await hideInTrace(index)).steps.map((step) => step.error?.message)
  }
  expect(await shown(got('nope'))).toEqual([undefined, got('nope', HIDDEN)])
  expect(await shown(got('Other'))).toEqual([undefined, got('Other')])
  expect(await shown('From-env-1')).toEqual([undefined, HIDDEN])
})

describe('what a run prints', () => {
  const block = (code: string, ...message: string[]): string =>
    ['', '  1) Login', `     Failure/Error: ${code}`, ...message, '     # ./a_spec.rb:5', ''].join(
      '\n'
    )
  const print = (pieces: Iterable<string>): { at: string[]; all: () => string } => {
    const at: string[] = []
    const mask = outputMask((_stream, text) => void at.push(text))
    for (const piece of pieces) mask.push('stdout', piece)
    return { at, all: () => (mask.flush(), at.join('')) }
  }
  const equal = ['', '       expected: "nope"', '            got: "hunter2"', '']

  it.each([
    ['of the environment', 'I type From-env-1 now\nand From-env-1', 'From-env-1'],
    ['a check found', block("expect(field['value']).to eq('nope')", ...equal), 'hunter2'],
    [
      'found by a check on several lines, with no empty line after it',
      block(
        'expect(',
        '         password_field.text',
        "       ).to include('x')",
        '       expected "hunter2" to include "x"'
      ),
      'hunter2'
    ],
    [
      'of one of several',
      block('x', '     1.2) Failure/Error: expect(password).to eq(1)', ...equal),
      'hunter2'
    ]
  ])('has no password %s, in one piece or in many', (_what, text, password) => {
    vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
    const wanted = text.replaceAll(password, HIDDEN)
    expect(print([text]).all()).toBe(wanted)
    expect(print(text).all()).toBe(wanted)
  })

  it('knows the line ends of Windows', () => {
    const text = (given: string): string =>
      block(`expect(${given}).to eq('nope')`, ...equal).replaceAll('\n', '\r\n')
    const hidden = text('login.password').replace('hunter2', HIDDEN)
    expect(print(text('login.password')).all()).toBe(hidden)
    expect(print(text('login.email')).all()).toBe(text('login.email'))
  })

  it('knows a failure in colour', () => {
    const text = block(
      'x',
      '     1.2) \u001b[31mFailure/Error: \u001b[0mexpect(password).to eq(1)',
      ...equal
    )
    expect(print(text).all()).not.toContain('hunter2')
  })

  it('knows what RSpec prints in colour, in one piece or in many', () => {
    const { printed } = coloured
    for (const text of [print([printed]).all(), print(printed).all()]) {
      expect(text).not.toContain('hunter2')
      expect(text).toContain('Login several lines')
    }
  })

  it('has no password with a colour in it, wherever a piece ends', () => {
    vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
    const text = 'I type From\u001b[0;32m-env\u001b[0m-1 now'
    expect(print(text).all()).toBe(`I type ${HIDDEN} now`)
    for (let at = 0; at < text.length; at++)
      expect(print([text.slice(0, at), text.slice(at)]).all()).toBe(`I type ${HIDDEN} now`)
    // An end that only looks like a colour is shown when nothing follows
    expect(print('100 \u001b[3').all()).toBe('100 \u001b[3')
  })

  it('keeps an ordinary failure as it is, also when it can only be judged by its file', () => {
    for (const given of ['email_field.value', 'page.title', 'shown']) {
      const text = block(`expect(${given}).to eq('nope')`, ...equal)
      expect(print(text).all()).toBe(text)
    }
  })

  it.each(['Waiting for login… ', '..F', '1% 2% 3%', '\r 10 %', 'Zeb'])(
    'shows %j at once, unless a password could start there',
    (text) => {
      vi.stubEnv('RAIDER_SECRET_1', 'Zebra-env-1')
      expect(print([text]).at.join('')).toBe(text === 'Zeb' ? '' : text)
      expect(print([text]).all()).toBe(text)
    }
  )

  it('keeps the streams and the workers apart', () => {
    vi.stubEnv('RAIDER_SECRET_1', 'From-env-1')
    const shown: unknown[] = []
    const mask = outputMask((...args) => void (args[1] && shown.push(args)))
    mask.push('stdout', 'From-', 1)
    mask.push('stdout', 'no', 2)
    mask.push('stderr', 'env-1', 1)
    mask.push('stdout', 'env-1\n', 1)
    expect(shown).toEqual([
      ['stdout', 'no', 2],
      ['stderr', 'env-1', 1],
      ['stdout', `${HIDDEN}\n`, 1]
    ])
  })
})
