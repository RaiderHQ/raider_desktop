import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import { mkdirSync, writeFileSync, existsSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { createHash, randomUUID } from 'crypto'

const testTracesDir = join(tmpdir(), 'raider-test-load-' + randomUUID())

// Two copies of one project: the same test ids in different folders
const project = join(testTracesDir, 'project')
const copy = join(testTracesDir, 'copy')
const rootOf = (dir: string): string =>
  join(
    testTracesDir,
    'project-traces',
    createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 32)
  )

vi.mock('electron', () => ({
  app: {
    getPath: () => testTracesDir
  }
}))

import loadTrace from '../../src/main/handlers/trace/loadTrace'
import { appState } from '../../src/main/handlers/appState'

describe('loadTrace handler', () => {
  beforeEach(() => {
    mkdirSync(project, { recursive: true })
    mkdirSync(copy, { recursive: true })
    appState.projectPath = project
  })

  afterEach(() => {
    appState.projectPath = null
    if (existsSync(testTracesDir)) {
      rmSync(testTracesDir, { recursive: true, force: true })
    }
  })

  it('returns success false when trace file does not exist', async () => {
    const result = await loadTrace('nonexistent-test-id')
    expect(result.success).toBe(false)
    expect(result.trace).toBeUndefined()
  })

  it('loads and parses trace JSON correctly', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    mkdirSync(tracesDir, { recursive: true })

    const traceData = [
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
        url: 'https://example.com',
        elementInfo: {
          tagName: 'BUTTON',
          selector: '#btn',
          strategy: 'id'
        }
      }
    ]

    writeFileSync(join(tracesDir, `${testId}.trace.json`), JSON.stringify(traceData), 'utf-8')

    const result = await loadTrace(testId)
    expect(result.success).toBe(true)
    expect(result.trace).toHaveLength(2)
    expect(result.trace![0].command).toBe('@driver.get("https://example.com")')
    expect(result.trace![1].elementInfo?.tagName).toBe('BUTTON')
  })

  it('returns success false for corrupted JSON', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    mkdirSync(tracesDir, { recursive: true })

    writeFileSync(join(tracesDir, `${testId}.trace.json`), '{invalid json!!!', 'utf-8')

    const result = await loadTrace(testId)
    expect(result.success).toBe(false)
  })

  it('preserves screenshotPath references', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    mkdirSync(tracesDir, { recursive: true })

    const traceData = [
      {
        id: 'step-1',
        command: '@driver.get("https://example.com")',
        timestamp: 1000,
        url: 'https://example.com',
        screenshotPath: '/some/path/step-1.jpg'
      }
    ]

    writeFileSync(join(tracesDir, `${testId}.trace.json`), JSON.stringify(traceData), 'utf-8')

    const result = await loadTrace(testId)
    expect(result.trace![0].screenshotPath).toBe('/some/path/step-1.jpg')
  })

  it.each(['..', '../x', 'a/b', '', '.'])('refuses the unsafe test id %j', async (id) => {
    expect(await loadTrace(id)).toEqual({ success: false })
  })

  const seed = (root: string, id: string, command: string): void => {
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, `${id}.trace.json`), JSON.stringify([{ id: 's', command }]))
  }

  it("never returns another project's trace for the same test id", async () => {
    seed(rootOf(project), 't1', 'original')
    appState.projectPath = copy
    expect(await loadTrace('t1')).toEqual({ success: false })
  })

  it('falls back to a trace from before traces were per project', async () => {
    seed(join(testTracesDir, 'traces'), 't1', 'shared')
    expect((await loadTrace('t1')).trace![0].command).toBe('shared')
    seed(rootOf(project), 't1', 'own')
    expect((await loadTrace('t1')).trace![0].command).toBe('own')
  })

  it('has no trace without a project', async () => {
    seed(join(testTracesDir, 'traces'), 't1', 'shared')
    appState.projectPath = null
    expect(await loadTrace('t1')).toEqual({ success: false })
  })
})
