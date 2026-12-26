import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  chmodSync,
  renameSync
} from 'fs'
import { tmpdir } from 'os'
import { createHash, randomUUID } from 'crypto'
import type { TraceStep } from '../../src/renderer/src/foundation/Types/traceStep'

const testTracesDir = join(tmpdir(), 'raider-test-traces-' + randomUUID())
// The recorder writes its pictures under tmpdir()/raider-traces; saveTrace copies only from there
const recorderDir = join(tmpdir(), 'raider-traces', 'test-' + randomUUID())
const mockSend = vi.fn()
const settled = vi.hoisted(() => ({ run: async (): Promise<void> => undefined }))
// Two copies of one project: the same test ids in different folders
const project = join(tmpdir(), 'raider-trace-project-' + randomUUID())
const copy = `${project}-copy`

/** Where a project's traces are, worked out here on purpose: a changed key would lose them all */
const rootOf = (dir: string): string =>
  join(
    testTracesDir,
    'project-traces',
    createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 32)
  )
const ownRoot = (): string => rootOf(project)

vi.mock('electron', () => ({
  app: {
    getPath: () => testTracesDir
  }
}))

vi.mock('../../src/main/handlers/appState', () => ({
  appState: {
    projectPath: null,
    tests: new Map(),
    mainWindow: {
      webContents: {
        send: (...args: unknown[]) => mockSend(...args)
      }
    }
  }
}))

vi.mock('../../src/main/handlers/project/setActiveProject', () => ({
  activationSettled: () => settled.run()
}))

import saveTrace from '../../src/main/handlers/trace/saveTrace'
import { appState } from '../../src/main/handlers/appState'

describe('saveTrace handler', () => {
  const testId = 'test-' + randomUUID()

  beforeEach(() => {
    vi.clearAllMocks()
    appState.tests = new Map()
    mkdirSync(recorderDir, { recursive: true })
    mkdirSync(project, { recursive: true })
    mkdirSync(copy, { recursive: true })
    appState.projectPath = project
    settled.run = async (): Promise<void> => undefined
  })

  afterEach(() => {
    if (existsSync(testTracesDir)) {
      rmSync(testTracesDir, { recursive: true, force: true })
    }
    rmSync(recorderDir, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
    rmSync(copy, { recursive: true, force: true })
  })

  it('saves trace JSON to the correct path', async () => {
    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: Date.now(),
        url: 'https://example.com'
      }
    ]

    const result = await saveTrace(project, testId, trace)

    expect(result.success).toBe(true)
    const jsonPath = join(ownRoot(), `${testId}.trace.json`)
    expect(existsSync(jsonPath)).toBe(true)

    const savedData = JSON.parse(readFileSync(jsonPath, 'utf-8'))
    expect(savedData).toHaveLength(1)
    expect(savedData[0].command).toBe('@driver.get("https://example.com")')
  })

  it('copies screenshots to trace directory', async () => {
    // Create a fake screenshot file
    // Where the recorder writes its pictures
    const srcDir = join(tmpdir(), 'raider-traces', 'test-src-' + randomUUID())
    mkdirSync(srcDir, { recursive: true })
    const srcScreenshot = join(srcDir, 'shot.jpg')
    writeFileSync(srcScreenshot, 'fake-image-data')

    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.find_element(:id, "btn").click',
        timestamp: Date.now(),
        url: 'https://example.com',
        screenshotPath: srcScreenshot
      }
    ]

    const result = await saveTrace(project, testId, trace)

    expect(result.success).toBe(true)

    // Verify screenshot was copied
    const destPath = join(ownRoot(), testId, 'step-1.jpg')
    expect(existsSync(destPath)).toBe(true)
    expect(readFileSync(destPath, 'utf-8')).toBe('fake-image-data')

    // Verify JSON references the new path
    const jsonPath = join(ownRoot(), `${testId}.trace.json`)
    const savedData = JSON.parse(readFileSync(jsonPath, 'utf-8'))
    expect(savedData[0].screenshotPath).toBe(destPath)

    rmSync(srcDir, { recursive: true, force: true })
  })

  it('skips missing screenshot files without failing', async () => {
    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: Date.now(),
        url: 'https://example.com',
        screenshotPath: '/nonexistent/path/shot.jpg'
      }
    ]

    const result = await saveTrace(project, testId, trace)
    expect(result.success).toBe(true)
  })

  // Both come from the renderer: a step id must not name a path, nor a picture come from anywhere
  it('copies no picture for a step id that would leave the trace folder', async () => {
    const src = join(recorderDir, 'pic.jpg')
    writeFileSync(src, 'x')
    const result = await saveTrace(project, testId, [
      { id: '../../escape', command: 'c', timestamp: 1, url: 'u', screenshotPath: src }
    ])
    expect(result.success).toBe(true)
    expect(existsSync(join(testTracesDir, 'escape.jpg'))).toBe(false)
    const saved = JSON.parse(readFileSync(join(ownRoot(), `${testId}.trace.json`), 'utf-8'))
    expect(saved[0].screenshotPath).toBeUndefined()
  })

  it('copies no picture from outside the recorder folder', async () => {
    const outside = join(testTracesDir, 'secret.txt')
    mkdirSync(testTracesDir, { recursive: true })
    writeFileSync(outside, 'secret')
    await saveTrace(project, testId, [
      { id: 'step-1', command: 'c', timestamp: 1, url: 'u', screenshotPath: outside }
    ])
    expect(existsSync(join(ownRoot(), testId, 'step-1.jpg'))).toBe(false)
    const saved = JSON.parse(readFileSync(join(ownRoot(), `${testId}.trace.json`), 'utf-8'))
    expect(saved[0].screenshotPath).toBeUndefined()
  })

  it('sets hasTrace flag on matching test in appState', async () => {
    appState.tests.set(testId, { id: testId, name: 'My Test', url: '', steps: [] })

    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: Date.now(),
        url: 'https://example.com'
      }
    ]

    await saveTrace(project, testId, trace)

    const test = appState.tests.get(testId)
    expect(test?.hasTrace).toBe(true)
  })

  it('broadcasts tests-updated after saving', async () => {
    appState.tests.set(testId, { id: testId, name: 'My Test', url: '', steps: [] })

    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: Date.now(),
        url: 'https://example.com'
      }
    ]

    await saveTrace(project, testId, trace)

    expect(mockSend).toHaveBeenCalledWith('tests-updated', expect.any(Array))
  })

  it('handles multiple trace steps', async () => {
    const trace: TraceStep[] = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: 1000,
        url: 'https://example.com'
      },
      {
        id: 'step-2',
        command: '@driver.find_element(:id, "btn").click',
        timestamp: 2000,
        url: 'https://example.com/page',
        elementInfo: {
          tagName: 'BUTTON',
          selector: '#btn',
          strategy: 'id',
          innerText: 'Click me'
        }
      },
      {
        id: 'step-3',
        command: '@driver.find_element(:css, "#input").send_keys("hello")',
        timestamp: 3000,
        url: 'https://example.com/page'
      }
    ]

    const result = await saveTrace(project, testId, trace)
    expect(result.success).toBe(true)

    const jsonPath = join(ownRoot(), `${testId}.trace.json`)
    const savedData = JSON.parse(readFileSync(jsonPath, 'utf-8'))
    expect(savedData).toHaveLength(3)
    expect(savedData[1].elementInfo?.tagName).toBe('BUTTON')
  })

  describe('per project', () => {
    const step = (id: string, extra: Partial<TraceStep> = {}): TraceStep => ({
      id,
      stepId: id,
      command: id,
      timestamp: 1,
      url: 'u',
      ...extra
    })
    const read = (root: string): TraceStep[] =>
      JSON.parse(readFileSync(join(root, `${testId}.trace.json`), 'utf-8'))

    it('keeps the traces of two projects with the same test id apart', async () => {
      await saveTrace(project, testId, [step('original')])
      appState.projectPath = copy
      await saveTrace(copy, testId, [step('copied')])

      expect(read(rootOf(project)).map((e) => e.id)).toEqual(['original'])
      expect(read(rootOf(copy)).map((e) => e.id)).toEqual(['copied'])
    })

    it('finds the same traces through a link to the project', async () => {
      const link = `${project}-link`
      symlinkSync(project, link)
      try {
        appState.projectPath = link
        expect((await saveTrace(link, testId, [step('a')])).success).toBe(true)
        expect(read(ownRoot()).map((e) => e.id)).toEqual(['a'])
      } finally {
        unlinkSync(link)
      }
    })

    it.each([[copy], [''], [null], [undefined], [3]])(
      'refuses the project %j when it is not the open one',
      async (other) => {
        const result = await saveTrace(other, testId, [step('a')])
        expect(result.success).toBe(false)
        expect(existsSync(join(testTracesDir, 'project-traces'))).toBe(false)
      }
    )

    it('refuses a save without a project', async () => {
      appState.projectPath = null
      expect((await saveTrace(null, testId, [step('a')])).success).toBe(false)
      expect(existsSync(join(testTracesDir, 'project-traces'))).toBe(false)
    })

    it('waits for a project that is still opening', async () => {
      appState.projectPath = copy
      settled.run = async (): Promise<void> => {
        appState.projectPath = project
      }
      expect((await saveTrace(project, testId, [step('a')])).success).toBe(true)
      expect(read(ownRoot())).toHaveLength(1)
    })

    it('stays in its project when another opens during the save', async () => {
      appState.tests.set(testId, { id: testId, name: 'Original', url: '', steps: [] })
      const saving = saveTrace(project, testId, [step('a')])
      const others = new Map([[testId, { id: testId, name: 'Copy', url: '', steps: [] }]])
      appState.projectPath = copy
      appState.tests = others

      expect((await saving).success).toBe(true)
      expect(read(rootOf(project)).map((e) => e.id)).toEqual(['a'])
      expect(existsSync(rootOf(copy))).toBe(false)
      expect(others.get(testId)).not.toHaveProperty('hasTrace')
      expect(mockSend).not.toHaveBeenCalled()
    })

    describe('with a trace from before traces were per project', () => {
      const shared = (): string => join(testTracesDir, 'traces')
      const sharedPic = (id: string): string => join(shared(), testId, `${id}.jpg`)

      beforeEach(() => {
        mkdirSync(join(shared(), testId), { recursive: true })
        writeFileSync(sharedPic('s1'), 'one')
        writeFileSync(sharedPic('s2'), 'two')
        writeFileSync(
          join(shared(), `${testId}.trace.json`),
          JSON.stringify([
            step('s1', { screenshotPath: sharedPic('s1') }),
            step('s2', { screenshotPath: sharedPic('s2') }),
            step('s3', { screenshotPath: sharedPic('s3') })
          ])
        )
      })

      it('copies what remains into the project and leaves the old files as they were', async () => {
        const before = readFileSync(join(shared(), `${testId}.trace.json`), 'utf-8')
        await saveTrace(project, testId, [step('s4')], ['s1', 's3', 's4'])

        const own = join(ownRoot(), testId, 's1.jpg')
        expect(read(ownRoot())).toEqual([
          step('s1', { screenshotPath: own }),
          // Its picture was already gone
          step('s3'),
          step('s4')
        ])
        expect(readFileSync(own, 'utf-8')).toBe('one')
        expect(existsSync(join(ownRoot(), testId, 's2.jpg'))).toBe(false)
        expect(readFileSync(join(shared(), `${testId}.trace.json`), 'utf-8')).toBe(before)
        expect(readFileSync(sharedPic('s2'), 'utf-8')).toBe('two')
      })

      it("uses the project's own trace once it has one", async () => {
        await saveTrace(project, testId, [step('own')])
        await saveTrace(project, testId, [], ['own', 's1'])
        expect(read(ownRoot()).map((e) => e.id)).toEqual(['own'])
      })
    })
  })

  describe('with stepIds (record from here)', () => {
    const tracesDir = ownRoot
    const picDir = (): string => join(tracesDir(), testId)
    const jsonPath = (): string => join(tracesDir(), `${testId}.trace.json`)
    const ids = (): string[] =>
      JSON.parse(readFileSync(jsonPath(), 'utf-8')).map((e: TraceStep) => e.id)

    const seed = (): void => {
      mkdirSync(picDir(), { recursive: true })
      writeFileSync(join(picDir(), 'e1.jpg'), 'one')
      writeFileSync(join(picDir(), 'e2.jpg'), 'two')
      const entries: TraceStep[] = [
        {
          id: 'e1',
          stepId: 's1',
          command: 'a',
          timestamp: 1,
          url: 'u',
          screenshotPath: join(picDir(), 'e1.jpg')
        },
        {
          id: 'e2',
          stepId: 's2',
          command: 'b',
          timestamp: 2,
          url: 'u',
          screenshotPath: join(picDir(), 'e2.jpg')
        }
      ]
      writeFileSync(jsonPath(), JSON.stringify(entries))
    }

    it('keeps the entries of the remaining steps and drops the rest with their pictures', async () => {
      seed()
      const src = join(recorderDir, 'tmp-e3.jpg')
      writeFileSync(src, 'three')
      const incoming: TraceStep = {
        id: 'e3',
        stepId: 's3',
        command: 'c',
        timestamp: 3,
        url: 'u',
        screenshotPath: src
      }

      const result = await saveTrace(project, testId, [incoming], ['s1', 's3'])

      expect(result.success).toBe(true)
      expect(ids()).toEqual(['e1', 'e3'])
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(false)
      expect(readFileSync(join(picDir(), 'e1.jpg'), 'utf-8')).toBe('one')
      expect(readFileSync(join(picDir(), 'e3.jpg'), 'utf-8')).toBe('three')
    })

    it('does not copy a picture onto itself', async () => {
      seed()
      const incoming: TraceStep = {
        id: 'e1',
        stepId: 's1',
        command: 'a',
        timestamp: 1,
        url: 'u',
        screenshotPath: join(picDir(), 'e1.jpg')
      }

      const result = await saveTrace(project, testId, [incoming], ['s1'])

      expect(result.success).toBe(true)
      expect(ids()).toEqual(['e1'])
      expect(readFileSync(join(picDir(), 'e1.jpg'), 'utf-8')).toBe('one')
    })

    it('keeps an entry whose picture was deleted, without its screenshotPath', async () => {
      seed()
      rmSync(join(picDir(), 'e1.jpg'))

      await saveTrace(project, testId, [], ['s1', 's2'])

      const saved = JSON.parse(readFileSync(jsonPath(), 'utf-8'))
      expect(saved.map((e: TraceStep) => e.id)).toEqual(['e1', 'e2'])
      expect(saved[0].screenshotPath).toBeUndefined()
      expect(saved[1].screenshotPath).toBe(join(picDir(), 'e2.jpg'))
    })

    it('keeps every file when the existing trace cannot be read', async () => {
      seed()
      writeFileSync(jsonPath(), '{not json')

      const result = await saveTrace(project, testId, [], ['s1'])

      expect(result.success).toBe(true)
      expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(true)
    })

    it('never deletes through a symlink out of the test folder', async () => {
      seed()
      const outside = join(tmpdir(), 'raider-outside-' + randomUUID())
      mkdirSync(outside, { recursive: true })
      writeFileSync(join(outside, 'keep.jpg'), 'safe')
      symlinkSync(outside, join(picDir(), 'link'))
      symlinkSync(join(outside, 'keep.jpg'), join(picDir(), 'file-link.jpg'))

      await saveTrace(project, testId, [], ['s1'])

      expect(readFileSync(join(outside, 'keep.jpg'), 'utf-8')).toBe('safe')
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(false)
      rmSync(outside, { recursive: true, force: true })
    })

    it('deletes nothing when the old trace is valid JSON but not a list', async () => {
      seed()
      writeFileSync(jsonPath(), '{"a":1}')
      await saveTrace(project, testId, [], ['s1'])
      expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(true)
    })

    it('deletes nothing when there is no old trace file', async () => {
      seed()
      rmSync(jsonPath())
      const result = await saveTrace(project, testId, [], ['s1'])
      expect(result.success).toBe(true)
      expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(true)
    })

    it.each(['..', 'a/b', '../x', ''])('refuses the test id %j and cleans nothing', async (bad) => {
      seed()
      const result = await saveTrace(project, bad, [], ['s1'])
      expect(result.success).toBe(false)
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(true)
      expect(existsSync(join(tracesDir(), 'a'))).toBe(false)
    })

    it('keeps entries that have no stepId, with their pictures', async () => {
      seed()
      writeFileSync(
        jsonPath(),
        JSON.stringify([
          {
            id: 'e1',
            command: 'a',
            timestamp: 1,
            url: 'u',
            screenshotPath: join(picDir(), 'e1.jpg')
          }
        ])
      )
      await saveTrace(project, testId, [], ['s9'])
      expect(ids()).toEqual(['e1'])
      expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
      expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(false)
    })

    it('does not clean a test folder that is a symlink', async () => {
      seed()
      const real = join(tracesDir(), 'elsewhere')
      renameSync(picDir(), real)
      symlinkSync(real, picDir())
      const result = await saveTrace(project, testId, [], ['s1'])
      expect(result.success).toBe(true)
      expect(existsSync(join(real, 'e2.jpg'))).toBe(true)
    })

    it('still succeeds when the clean-up fails', async () => {
      seed()
      chmodSync(picDir(), 0o555)
      try {
        const result = await saveTrace(project, testId, [], ['s1'])
        expect(result.success).toBe(true)
        expect(mockSend).toHaveBeenCalledWith('tests-updated', expect.any(Array))
        expect(ids()).toEqual(['e1'])
      } finally {
        chmodSync(picDir(), 0o755)
      }
    })

    it('keeps both pictures of two overlapping saves', async () => {
      const a = join(recorderDir, 'tmp-a.jpg')
      const b = join(recorderDir, 'tmp-b.jpg')
      mkdirSync(testTracesDir, { recursive: true })
      writeFileSync(a, 'A')
      writeFileSync(b, 'B')
      const entry = (id: string, stepId: string, src: string): TraceStep => ({
        id,
        stepId,
        command: id,
        timestamp: 1,
        url: 'u',
        screenshotPath: src
      })
      await Promise.all([
        saveTrace(project, testId, [entry('ea', 's1', a)], ['s1', 's2']),
        saveTrace(project, testId, [entry('eb', 's2', b)], ['s1', 's2'])
      ])
      expect(ids()).toEqual(['ea', 'eb'])
      expect(existsSync(join(picDir(), 'ea.jpg'))).toBe(true)
      expect(existsSync(join(picDir(), 'eb.jpg'))).toBe(true)
    })

    it.each([
      { stepIds: 's1' },
      { stepIds: [1, 2] },
      { stepIds: [null] },
      { stepIds: { length: 1 } }
    ])(
      'deletes nothing for step ids that are not a list of text: $stepIds',
      async ({ stepIds }) => {
        seed()
        // A string would otherwise be read character by character
        const result = await saveTrace(project, testId, [], stepIds as unknown as string[])
        expect(result.success).toBe(true)
        expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
        expect(existsSync(join(picDir(), 'e2.jpg'))).toBe(true)
      }
    )

    it("keeps today's behaviour without stepIds", async () => {
      seed()
      await saveTrace(project, testId, [{ id: 'e9', command: 'z', timestamp: 9, url: 'u' }])
      expect(ids()).toEqual(['e9'])
      expect(existsSync(join(picDir(), 'e1.jpg'))).toBe(true)
    })
  })
})
