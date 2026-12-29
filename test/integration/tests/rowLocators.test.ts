import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

const mockDialog = vi.hoisted(() => ({ showOpenDialog: vi.fn() }))
const mockUserData = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: mockDialog,
  app: { getPath: (): string => mockUserData.dir }
}))

import { appState } from '../../../src/main/handlers/appState'
import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import saveRecording from '../../../src/main/handlers/recording/saveRecording'
import importTest from '../../../src/main/handlers/io/importTest'
import importProject from '../../../src/main/handlers/io/importProject'
import { withoutRowLocators } from '../../../src/main/handlers/tests/rowLocators'
import { writeExportHeader } from '../../../src/main/codegen/exportHeader'
import type { ElementTarget, Step } from '../../../src/shared/types/step'
import type { Test } from '../../../src/shared/types/test'

const xpath = '//*[row]//*[button]'
const element: ElementTarget = {
  strategy: 'xpath',
  value: xpath,
  label: 'Remove',
  locator: {
    by: 'within',
    container: { role: 'row', text: 'Ada' },
    inner: { by: 'role', role: 'button', name: 'Remove' }
  }
}
const plain: ElementTarget = { ...element, locator: { by: 'xpath', value: xpath } }
const click: Step = { id: 's1', kind: 'click', element }
const steps: Step[] = [{ id: 's0', kind: 'navigate', url: 'https://a.test' }, click]
const ROW = "driver.find_element(by_role('row', has_text: 'Ada'))"
const PLAIN = `driver.find_element(xpath: '${xpath}').click`

let project: string
let other: string
const win = { webContents: { send: vi.fn() } } as never

async function open(version: string | null): Promise<void> {
  await writeFile(join(project, 'Gemfile'), "gem 'rspec'\ngem 'ruby_raider'\n")
  if (version) {
    const lock = `GEM\n  specs:\n    ruby_raider (${version})\n`
    await writeFile(join(project, 'Gemfile.lock'), lock)
  } else await rm(join(project, 'Gemfile.lock'), { force: true })
  await setActiveProject(project)
}
const saved = (): Test => Array.from(appState.tests.values())[0]
const spec = (): Promise<string> => readFile(join(project, saved().file!), 'utf-8')

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'raider-rows-'))
  other = await mkdtemp(join(tmpdir(), 'raider-rows-from-'))
  mockUserData.dir = other
  appState.mainWindow = win
})
afterEach(async () => {
  await setActiveProject(null)
  await rm(project, { recursive: true, force: true })
  await rm(other, { recursive: true, force: true })
})

type Arrival = Promise<{ success: boolean }>
const arrivals: Array<[string, () => Arrival]> = [
  // Copy, paste and duplicate save the steps under a new id
  [
    'paste',
    (): Arrival => saveRecording(win, project, { id: 'copy', name: 'Rows', url: '', steps })
  ],
  [
    'import-test',
    async (): Arrival => {
      const file = join(other, 'rows_spec.rb')
      await writeFile(file, writeExportHeader({ testName: 'Rows', steps }))
      mockDialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [file] })
      return importTest(win)
    }
  ],
  [
    'import-project',
    async (): Arrival => {
      await mkdir(join(other, 'exported'))
      const file = join(other, 'exported', 'rows_spec.rb')
      await writeFile(file, writeExportHeader({ testName: 'Rows', steps }))
      const filePaths = [join(other, 'exported')]
      mockDialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths })
      return importProject(win)
    }
  ]
]

describe.each(arrivals)('%s of a test with a row step', (_name, arrive) => {
  it.each(['4.2.0', null])('becomes plain XPath on ruby_raider %s', async (version) => {
    await open(version)
    expect(await arrive()).toMatchObject({ success: true })
    expect(saved().steps[1]).toMatchObject({ kind: 'click', element: plain })
    expect(await spec()).toContain(PLAIN)
  })

  it('stays as it is on 4.3', async () => {
    await open('4.3.0')
    expect(await arrive()).toMatchObject({ success: true })
    expect(saved().steps[1]).toMatchObject({ kind: 'click', element })
    expect(await spec()).toContain(ROW)
  })
})

it('a test already in the project keeps its row steps when the version goes back', async () => {
  await open('4.3.0')
  const test = { id: 'mine', name: 'Rows', url: '', steps }
  await saveRecording(win, project, test)
  await open('4.2.0')
  await saveRecording(win, project, { ...test, name: 'Rows again' })
  expect(saved()).toMatchObject({ name: 'Rows again' })
  expect(saved().steps[1]).toMatchObject({ element })
})

describe('withoutRowLocators', () => {
  it('changes row locators only', () => {
    const others: Step[] = [
      steps[0],
      { id: 'a', kind: 'click', element: { strategy: 'id', value: 'x' } },
      { id: 'b', kind: 'switchFrame' },
      { id: 'c', kind: 'assert', check: 'titleEquals', expected: 'x' }
    ]
    expect(withoutRowLocators([...others, click])).toEqual([
      ...others,
      { ...click, element: plain }
    ])
  })

  it('does not call a fallback XPath when an imported file says it is not', () => {
    const odd: Step = { ...click, element: { ...element, strategy: 'css', value: '.x' } }
    expect(withoutRowLocators([odd])).toEqual([
      { ...click, element: { strategy: 'css', value: '.x', label: 'Remove' } }
    ])
  })
})
