import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cp, mkdtemp, mkdir, readFile, writeFile, rm, access, readdir, chmod } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const mockDialog = vi.hoisted(() => ({ showOpenDialog: vi.fn() }))
const mockUserData = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: mockDialog,
  app: { getPath: (): string => mockUserData.dir }
}))
const mockSafeExec = vi.hoisted(() => vi.fn())
vi.mock('../../../src/main/utils/safeExec', () => ({ safeExec: mockSafeExec }))

import { appState } from '../../../src/main/handlers/appState'
import { DEFAULT_RECORDER_SETTINGS } from '../../../src/main/handlers/config/projectSettings'
import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import deleteTest from '../../../src/main/handlers/deleteTest'
import saveRecording from '../../../src/main/handlers/recording/saveRecording'
import startRecordingMain from '../../../src/main/handlers/recording/startRecordingMain'
import importTest from '../../../src/main/handlers/io/importTest'
import getTests from '../../../src/main/handlers/getTests'
import saveTrace from '../../../src/main/handlers/trace/saveTrace'
import loadTrace from '../../../src/main/handlers/trace/loadTrace'
import * as loading from '../../../src/main/handlers/tests/loadTests'
import {
  filesStore,
  saveRecordedTestInProject,
  tagSavedTest
} from '../../../src/main/handlers/tests/recordedStore'
import { saveRecordedTest } from '../../../src/main/handlers/tests/recordedTests'
import * as sidecars from '../../../src/main/handlers/tests/sidecar'
import { readSidecar } from '../../../src/main/handlers/tests/sidecar'
import type { Test } from '../../../src/shared/types/test'

let project: string
let other: string
const send = vi.fn()
const win = { webContents: { send }, reload: vi.fn() } as never

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )
const readJson = async (p: string): Promise<{ version: number; suites: unknown[] }> =>
  JSON.parse(await readFile(p, 'utf-8'))
const suitesJson = (dir: string): string => join(dir, '.raider', 'suites.json')
const sidecarJson = (file: string): string => join(project, '.raider', 'tests', `${file}.json`)

const checkout = (id = 't-checkout'): Test => ({
  id,
  name: 'Checkout',
  url: 'https://shop.test',
  steps: [{ id: `${id}-s1`, kind: 'navigate', url: 'https://shop.test/cart' }]
})

const layout = {
  framework: 'rspec',
  automation: 'selenium',
  specPath: 'spec',
  featurePath: 'features',
  helperPath: 'helpers',
  recordable: true
} as const

/** What the renderer was last told the project's tests are. */
const lastTests = (): Test[] => {
  const calls = send.mock.calls.filter(([channel]) => channel === 'tests-updated')
  return calls.at(-1)![1]
}

async function rspecProject(dir: string): Promise<void> {
  await writeFile(join(dir, 'Gemfile'), "gem 'rspec'\ngem 'selenium-webdriver'\n")
}

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'raider-store-'))
  other = await mkdtemp(join(tmpdir(), 'raider-store-other-'))
  mockUserData.dir = other
  await rspecProject(project)
  appState.projectPath = null
  appState.tests = new Map()
  appState.mainWindow = win
  appState.recorderSettings = { ...DEFAULT_RECORDER_SETTINGS }
  send.mockClear()
  mockSafeExec.mockReset()
  mockSafeExec.mockResolvedValue({ stdout: '{"examples":[]}', stderr: '', exitCode: 0 })
})

afterEach(async () => {
  await setActiveProject(null)
  vi.restoreAllMocks()
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
})

describe('recorded tests as project files', () => {
  it('save writes the spec file and its record, and tells the renderer', async () => {
    await setActiveProject(project)

    const result = await saveRecording(win, project, checkout())

    // The saved test comes back with its file, so the page can say where it went
    expect(result).toEqual({
      success: true,
      test: expect.objectContaining({ id: 't-checkout', file: 'spec/checkout_spec.rb' })
    })
    expect(await exists(join(project, 'spec', 'checkout_spec.rb'))).toBe(true)
    expect(await exists(sidecarJson('spec/checkout_spec.rb'))).toBe(true)
    // No suites file is written for it any more
    expect(await exists(suitesJson(project))).toBe(false)
    expect(lastTests()).toEqual([
      { ...checkout(), file: 'spec/checkout_spec.rb', ownership: 'recorded' }
    ])
  })

  it('autosaving an existing test updates its file in place', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    await saveRecording(win, project, { ...checkout(), name: 'Checkout renamed' })

    expect((await readdir(join(project, 'spec'))).sort()).toEqual(['checkout_spec.rb'])
    expect(await readFile(join(project, 'spec', 'checkout_spec.rb'), 'utf-8')).toContain(
      'Checkout renamed'
    )
    expect(lastTests()).toHaveLength(1)
  })

  it('autosaving a known test reads only its own sidecar, not every one', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    await saveRecording(win, project, checkout('other'))
    const scan = vi.spyOn(sidecars, 'listSidecars')

    await saveRecording(win, project, { ...checkout(), name: 'Checkout again' })

    expect(scan).not.toHaveBeenCalled()
  })

  it('save of code-owned returns codeOwned', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    const spec = join(project, 'spec', 'checkout_spec.rb')
    await writeFile(spec, (await readFile(spec, 'utf-8')) + '\nputs "hand edit"\n')

    const result = await saveRecording(win, project, { ...checkout(), name: 'Renamed' })

    expect(result).toEqual({ success: false, error: 'codeOwned' })
    expect(await readFile(spec, 'utf-8')).toContain('hand edit')
    expect(lastTests()[0].ownership).toBe('codeOwnedWasRecorded')
  })

  it('refuses a test whose steps it cannot store', async () => {
    await setActiveProject(project)

    const result = await saveRecording(win, project, {
      ...checkout(),
      steps: [{ nope: true }]
    } as never)

    expect(result.success).toBe(false)
    expect(await exists(join(project, 'spec'))).toBe(false)
  })

  it('delete removes a recorded file', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())

    expect(await deleteTest(win, { testId: 't-checkout' })).toEqual({ success: true })

    expect(await exists(join(project, 'spec', 'checkout_spec.rb'))).toBe(false)
    expect(lastTests()).toEqual([])
  })

  it('delete keeps code-owned file', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    const spec = join(project, 'spec', 'checkout_spec.rb')
    await writeFile(spec, (await readFile(spec, 'utf-8')) + '\nputs "hand edit"\n')

    expect(await deleteTest(win, { testId: 't-checkout' })).toEqual({
      success: true,
      codeOwned: true
    })

    expect(await readFile(spec, 'utf-8')).toContain('hand edit')
    expect(lastTests()).toEqual([])
  })

  it('import never overwrites', async () => {
    await setActiveProject(project)
    await mkdir(join(project, 'spec'))
    const handWritten = "describe 'Checkout' do\n  it('works') { expect(1).to eq 1 }\nend\n"
    await writeFile(join(project, 'spec', 'checkout_spec.rb'), handWritten)
    await writeFile(join(other, 'checkout.rb'), '# Test: Checkout\n')
    mockDialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [join(other, 'checkout.rb')]
    })

    const first = await importTest(win)
    await saveRecording(win, project, { ...first.test!, name: 'Other name' })
    const second = await importTest(win)

    expect(first.success).toBe(true)
    expect(second.success).toBe(true)
    expect(second.test!.id).not.toBe(first.test!.id)
    expect(await readFile(join(project, 'spec', 'checkout_spec.rb'), 'utf-8')).toBe(handWritten)
    expect((await readdir(join(project, 'spec'))).sort()).toEqual([
      'checkout_2_spec.rb',
      'checkout_3_spec.rb',
      'checkout_spec.rb'
    ])
  })

  it('import takes the tags of the describe line', async () => {
    await setActiveProject(project)
    await writeFile(
      join(other, 'login.rb'),
      "# Test: Login\ndescribe 'Login', :smoke, :regression do\nend\n"
    )
    mockDialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [join(other, 'login.rb')]
    })

    const result = await importTest(win)

    expect(result.test!.tags).toEqual(['regression', 'smoke'])
    expect(await readFile(join(project, 'spec', 'login_spec.rb'), 'utf-8')).toContain(
      ':regression, :smoke'
    )
  })

  it('restart round trip', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())

    await setActiveProject(null)
    await setActiveProject(project)

    expect(await getTests()).toEqual([
      { ...checkout(), file: 'spec/checkout_spec.rb', ownership: 'recorded' }
    ])
  })

  it('a save through the store of a project that is no longer active is refused', async () => {
    await setActiveProject(project)
    const stale = filesStore()!
    await rspecProject(other)
    await setActiveProject(other)

    const result = await saveRecordedTestInProject(stale, checkout())

    expect(result.success).toBe(false)
    expect(await exists(join(project, 'spec'))).toBe(false)
    expect(await exists(join(other, 'spec'))).toBe(false)
  })

  it('a save without a project says so', async () => {
    const result = await saveRecording(win, project, checkout())
    expect(result).toEqual({ success: false, error: 'No project is open.' })
  })
})

describe('activation', () => {
  const suites = JSON.stringify({
    version: 2,
    suites: [{ id: 's1', name: 'Old', tests: [checkout()] }]
  })
  const writeSuites = async (body: string): Promise<void> => {
    await mkdir(join(project, '.raider'), { recursive: true })
    await writeFile(suitesJson(project), body)
  }

  it('a project that cannot record shows its recorded tests and refuses to change them', async () => {
    await saveRecordedTest(project, layout, checkout())
    await writeFile(join(project, 'Gemfile'), "gem 'rspec'\ngem 'capybara'\n")

    await setActiveProject(project)
    const saved = await saveRecording(win, project, checkout())

    expect(lastTests()[0].id).toBe('t-checkout')
    expect(saved.success).toBe(false)
    expect(saved.error).toMatch(/can't record/)
  })

  it('never opens suites.json: a file of any age or state is left exactly as it is', async () => {
    for (const body of [suites, JSON.stringify({ version: 9, suites: [] }), '{not json']) {
      await writeSuites(body)
      const result = await setActiveProject(project)
      expect(result.success).toBe(true)
      expect(await readFile(suitesJson(project), 'utf-8')).toBe(body)
    }
    // Its tests are not turned into spec files, and nothing about it is announced
    expect(await exists(join(project, 'spec'))).toBe(false)
    expect(send.mock.calls.map(([channel]) => channel).sort()).toEqual(
      ['tests-updated', 'tests-updated', 'tests-updated'].sort()
    )
  })

  it('says why opening failed when the tests cannot be loaded', async () => {
    vi.spyOn(loading, 'loadRecordedTests').mockRejectedValueOnce(new Error('scan failed'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const result = await setActiveProject(project)

    expect(result.success).toBe(false)
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('Could not load the recorded tests'),
      expect.any(Error)
    )
  })
})

describe('saves are tied to the project the renderer is working on', () => {
  it('refuses a save for another project with a fixed error', async () => {
    await setActiveProject(project)

    const result = await saveRecording(win, other, checkout())

    expect(result).toEqual({
      success: false,
      error: 'The project was closed before this change could be saved.'
    })
    expect(await exists(join(project, 'spec'))).toBe(false)
    expect(await exists(join(other, 'spec'))).toBe(false)
  })

  it('refuses a save with no project path at all', async () => {
    await setActiveProject(project)
    expect((await saveRecording(win, undefined, checkout())).success).toBe(false)
    expect(await exists(join(project, 'spec'))).toBe(false)
  })
})

describe('deleting', () => {
  it('keeps the test when its files cannot be removed, and says so', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    const spec = join(project, 'spec')
    await chmod(spec, 0o555)
    try {
      const result = await deleteTest(win, { testId: 't-checkout' })

      // Running as root can delete anyway; elsewhere the failure must keep the test
      if (!result.success) {
        expect(result.error).toBe('The test could not be deleted.')
        expect(appState.tests.has('t-checkout')).toBe(true)
        expect(await exists(join(spec, 'checkout_spec.rb'))).toBe(true)
      }
    } finally {
      await chmod(spec, 0o755)
    }
  })

  it('reports a failed removal without touching the list', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const recordedTests = await import('../../../src/main/handlers/tests/recordedTests')
    vi.spyOn(recordedTests, 'deleteRecordedTest').mockRejectedValueOnce(
      Object.assign(new Error('EACCES'), { code: 'EACCES' })
    )

    const result = await deleteTest(win, { testId: 't-checkout' })

    expect(result).toEqual({ success: false, error: 'The test could not be deleted.' })
    expect(appState.tests.has('t-checkout')).toBe(true)
  })

  it('says a test edited in code kept its file', async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    const spec = join(project, 'spec', 'checkout_spec.rb')
    await writeFile(spec, (await readFile(spec, 'utf-8')) + '\nputs "hand edit"\n')

    expect(await deleteTest(win, { testId: 't-checkout' })).toEqual({
      success: true,
      codeOwned: true
    })
    expect(appState.tests.has('t-checkout')).toBe(false)
  })
})

describe('tagSavedTest', () => {
  it('writes the tags into the sidecar and the describe line, and the stored copy', async () => {
    await setActiveProject(project)
    const saved = await saveRecording(win, project, checkout())

    const tagged = await tagSavedTest(filesStore()!, saved.test!, ['Smoke', 'login', 'bad tag'])

    expect(tagged.tags).toEqual(['login', 'smoke'])
    expect(appState.tests.get('t-checkout')?.tags).toEqual(['login', 'smoke'])
    expect(await readFile(join(project, 'spec', 'checkout_spec.rb'), 'utf-8')).toContain(
      "describe 'Checkout', :login, :smoke do"
    )
    expect((await readSidecar(project, 'spec/checkout_spec.rb'))?.tags).toEqual(['login', 'smoke'])
  })

  it('does nothing without tags', async () => {
    await setActiveProject(project)
    const saved = await saveRecording(win, project, checkout())
    expect(await tagSavedTest(filesStore()!, saved.test!, [])).toBe(saved.test)
  })

  it('keeps the test, untagged, when the tags cannot be written', async () => {
    await setActiveProject(project)
    const saved = await saveRecording(win, project, checkout())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const recordedTests = await import('../../../src/main/handlers/tests/recordedTests')
    vi.spyOn(recordedTests, 'setTagsForFile').mockRejectedValueOnce(new Error('disk full'))

    expect(await tagSavedTest(filesStore()!, saved.test!, ['smoke'])).toBe(saved.test)
    expect(appState.tests.get('t-checkout')?.tags).toBeUndefined()
  })
})

describe('recorded tests found in the project', () => {
  it('every recorded test is listed when the project opens', async () => {
    await saveRecordedTest(project, layout, checkout('a'))
    await saveRecordedTest(project, layout, { ...checkout('b'), name: 'Second' })

    await setActiveProject(project)

    expect(
      lastTests()
        .map((t) => t.id)
        .sort()
    ).toEqual(['a', 'b'])
  })

  it('ignores a sidecar stored somewhere other than its file says', async () => {
    await saveRecordedTest(project, layout, checkout('real'))
    const sidecar = JSON.parse(await readFile(sidecarJson('spec/checkout_spec.rb'), 'utf-8'))
    await mkdir(join(project, '.raider', 'tests', 'spec', 'elsewhere'), { recursive: true })
    await writeFile(
      sidecarJson('spec/elsewhere/other_spec.rb'),
      JSON.stringify({ ...sidecar, id: 'stray', file: 'spec/checkout_spec.rb' })
    )

    expect((await loading.loadRecordedTests(project)).map((t) => t.id)).toEqual(['real'])
  })

  it('a missing spec file still counts as recorded', async () => {
    await saveRecordedTest(project, layout, checkout('gone'))
    await rm(join(project, 'spec', 'checkout_spec.rb'))

    expect(await loading.loadRecordedTests(project)).toEqual([
      expect.objectContaining({ id: 'gone', ownership: 'recorded' })
    ])
  })

  it('a test edited in code is listed too, still view-only', async () => {
    await saveRecordedTest(project, layout, checkout('loose'))
    const spec = join(project, 'spec', 'checkout_spec.rb')
    await writeFile(spec, (await readFile(spec, 'utf-8')) + '\nputs "hand edit"\n')

    await setActiveProject(project)

    expect(lastTests()[0]).toMatchObject({ id: 'loose', ownership: 'codeOwnedWasRecorded' })
    expect(await readFile(spec, 'utf-8')).toContain('hand edit')
  })

  it('two records with the same id resolve to the same file every time', async () => {
    await saveRecordedTest(project, layout, checkout('dup'))
    // A copy left behind by a crash mid-rename: same id, another file
    const sidecar = JSON.parse(await readFile(sidecarJson('spec/checkout_spec.rb'), 'utf-8'))
    await mkdir(join(project, 'spec', 'a'), { recursive: true })
    await mkdir(join(project, '.raider', 'tests', 'spec', 'a'), { recursive: true })
    await writeFile(
      join(project, 'spec', 'a', 'checkout_spec.rb'),
      await readFile(join(project, 'spec', 'checkout_spec.rb'), 'utf-8')
    )
    await writeFile(
      sidecarJson('spec/a/checkout_spec.rb'),
      JSON.stringify({ ...sidecar, file: 'spec/a/checkout_spec.rb' })
    )

    await setActiveProject(project)
    const first = await getTests()
    await setActiveProject(null)
    await setActiveProject(project)
    const second = await getTests()

    expect(first).toHaveLength(1)
    expect(first[0].file).toBe('spec/a/checkout_spec.rb')
    expect(second.map((t) => t.file)).toEqual(['spec/a/checkout_spec.rb'])
    expect(await exists(join(project, 'spec', 'checkout_spec.rb'))).toBe(true)
  })
})

// A copied project has its original's test ids: their traces must not be shared
describe('recorded traces of a copied project', () => {
  const trace = [{ id: 'e1', stepId: 't-checkout-s1', command: '', timestamp: 1, url: '' }]
  let copied: string

  beforeEach(async () => {
    await setActiveProject(project)
    await saveRecording(win, project, checkout())
    copied = join(other, 'copied')
    await cp(project, copied, { recursive: true })
    expect((await saveTrace(project, 't-checkout', trace)).success).toBe(true)
  })

  it('only the project that was recorded has the trace', async () => {
    expect((await getTests())[0].hasTrace).toBe(true)
    await setActiveProject(copied)
    const tests = await getTests()
    expect(tests).toHaveLength(1)
    expect(tests[0].hasTrace).toBeUndefined()
  })

  it('get-tests answers for the project that opened while it was looking up traces', async () => {
    const listing = getTests()
    await Promise.resolve()
    await Promise.resolve()
    appState.projectPath = copied
    appState.tests = new Map([['t-other', checkout('t-other')]])
    expect((await listing).map((t) => t.id)).toEqual(['t-other'])
  })

  it("deleting the test in the copy keeps the original's trace, and the other way round", async () => {
    await setActiveProject(copied)
    await saveTrace(copied, 't-checkout', trace)
    expect(await deleteTest(win, { testId: 't-checkout' })).toEqual({ success: true })
    await vi.waitFor(async () => expect((await loadTrace('t-checkout')).success).toBe(false))

    await setActiveProject(project)
    expect((await loadTrace('t-checkout')).success).toBe(true)
  })

  it('a delete followed at once by a project switch only reaches its own project', async () => {
    await setActiveProject(copied)
    await saveTrace(copied, 't-checkout', trace)
    await setActiveProject(project)
    const deleting = deleteTest(win, { testId: 't-checkout' })
    await Promise.resolve()
    await Promise.all([deleting, setActiveProject(copied)])
    expect(await deleting).toEqual({ success: true })

    expect((await loadTrace('t-checkout')).success).toBe(true)
    await setActiveProject(project)
    await vi.waitFor(async () => expect((await loadTrace('t-checkout')).success).toBe(false))
    await setActiveProject(copied)
    expect((await loadTrace('t-checkout')).success).toBe(true)
  })
})

// An older renderer could start a flow recording and send kind: 'flow'. Saving writes a spec
// and its record only: nothing goes under flows/ or .raider/tests/flows/.
describe('save-recording after a flow request', () => {
  it('writes the spec, never a file or record under flows/', async () => {
    await mkdir(join(project, 'flows'))
    await writeFile(join(project, 'flows', 'flow_helper.rb'), '# helper\n')
    await setActiveProject(project)
    appState.sessionUrl = 'https://shop.test/'
    const start = startRecordingMain as (options?: unknown) => ReturnType<typeof startRecordingMain>
    expect((await start({ mode: 'flow' })).success).toBe(true)
    appState.recorderWebContentsId = 42

    try {
      const sent = { ...checkout(), kind: 'flow', inputs: [{ name: 'q', default: 'x' }] }
      const result = await saveRecording(win, project, sent as Test)

      expect(result).toEqual({
        success: true,
        test: expect.objectContaining({ file: 'spec/checkout_spec.rb' })
      })
      expect(await readdir(join(project, 'flows'))).toEqual(['flow_helper.rb'])
      expect(await exists(join(project, '.raider', 'tests', 'flows'))).toBe(false)
      const raw = await readFile(sidecarJson('spec/checkout_spec.rb'), 'utf-8')
      expect(raw).not.toMatch(/"kind":\s*"flow"|"inputs"/)
    } finally {
      appState.recorderWebContentsId = null
    }
  })
})

describe('a test of the other kind', () => {
  const phoneTest: Test = {
    ...checkout('t-phone'),
    steps: [{ id: 'o', kind: 'openApp', os: 'ios' }]
  }

  it('is not saved into a project of websites, nor a website into one of apps', async () => {
    await setActiveProject(project)
    const store = filesStore()!
    const refused = { success: false, error: expect.stringContaining("can't be mixed") }
    expect(await saveRecordedTestInProject(store, phoneTest)).toEqual(refused)
    const mobile = { ...store, layout: { ...store.layout, automation: 'appium' as const } }
    expect(await saveRecordedTestInProject(mobile, checkout())).toEqual(refused)
    // Nor one found by its row, which an older ruby_raider would get as plain XPath
    const locator = { by: 'within', container: { role: 'row', text: 'Ada' }, inner: null } as const
    const element = { strategy: 'xpath', value: '//tr', locator } as const
    const rows: Test = { ...checkout('t-rows'), steps: [{ id: 'r', kind: 'click', element }] }
    expect(await saveRecordedTestInProject(mobile, rows)).toEqual(refused)
    expect(await saveRecordedTestInProject(store, rows)).toMatchObject({ success: true })
    expect(await saveRecordedTestInProject(mobile, phoneTest)).toMatchObject({ success: true })
  })
})
