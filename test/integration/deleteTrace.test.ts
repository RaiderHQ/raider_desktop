import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import { mkdirSync, writeFileSync, existsSync, realpathSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { createHash, randomUUID } from 'crypto'

// userData sits two levels inside its own sandbox, so even a broken guard with an id of
// '..' or '../..' could only reach folders this test made
const sandbox = join(tmpdir(), 'raider-test-delete-' + randomUUID())
const testTracesDir = join(sandbox, 'a', 'userData')

// Two copies of one project: the same test ids in different folders
const project = join(sandbox, 'project')
const copy = join(sandbox, 'copy')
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

import deleteTrace from '../../src/main/handlers/trace/deleteTrace'

describe('deleteTrace handler', () => {
  beforeEach(() => {
    mkdirSync(project, { recursive: true })
    mkdirSync(copy, { recursive: true })
  })

  afterEach(() => {
    if (existsSync(sandbox)) {
      rmSync(sandbox, { recursive: true, force: true })
    }
  })

  // A test id can come from a sidecar in the project, which a cloned repo controls
  it.each(['..', '../..', '', '.', 'a/b', 'a\\b', '../outside'])(
    'refuses the unsafe test id %j and deletes nothing',
    async (testId) => {
      const tracesDir = rootOf(project)
      mkdirSync(join(tracesDir, 'keep'), { recursive: true })
      writeFileSync(join(testTracesDir, 'other.json'), '{}')
      mkdirSync(join(testTracesDir, 'outside'), { recursive: true })
      await deleteTrace(project, testId)
      expect(existsSync(join(tracesDir, 'keep'))).toBe(true)
      expect(existsSync(join(testTracesDir, 'other.json'))).toBe(true)
      expect(existsSync(join(testTracesDir, 'outside'))).toBe(true)
      expect(existsSync(join(sandbox, 'a'))).toBe(true)
    }
  )

  it('refuses a test id that is not a string', async () => {
    await expect(deleteTrace(project, 3 as unknown as string)).resolves.toBeUndefined()
  })

  it('deletes trace JSON file', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    mkdirSync(tracesDir, { recursive: true })

    const jsonPath = join(tracesDir, `${testId}.trace.json`)
    writeFileSync(jsonPath, '[]', 'utf-8')
    expect(existsSync(jsonPath)).toBe(true)

    await deleteTrace(project, testId)
    expect(existsSync(jsonPath)).toBe(false)
  })

  it('deletes trace screenshot directory', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    const testTraceDir = join(tracesDir, testId)
    mkdirSync(testTraceDir, { recursive: true })

    writeFileSync(join(testTraceDir, 'step-1.jpg'), 'fake-image')
    writeFileSync(join(testTraceDir, 'step-2.jpg'), 'fake-image')

    expect(existsSync(testTraceDir)).toBe(true)

    await deleteTrace(project, testId)
    expect(existsSync(testTraceDir)).toBe(false)
  })

  it('deletes both JSON and screenshot directory', async () => {
    const testId = 'test-' + randomUUID()
    const tracesDir = rootOf(project)
    const testTraceDir = join(tracesDir, testId)
    mkdirSync(testTraceDir, { recursive: true })

    const jsonPath = join(tracesDir, `${testId}.trace.json`)
    writeFileSync(jsonPath, '[]', 'utf-8')
    writeFileSync(join(testTraceDir, 'step-1.jpg'), 'fake-image')

    await deleteTrace(project, testId)

    expect(existsSync(jsonPath)).toBe(false)
    expect(existsSync(testTraceDir)).toBe(false)
  })

  it('does not throw when files do not exist', async () => {
    const testId = 'nonexistent-' + randomUUID()
    await expect(deleteTrace(project, testId)).resolves.not.toThrow()
  })

  it('leaves the trace of the same test id in a copied project, and an old shared one', async () => {
    const roots = [rootOf(project), rootOf(copy), join(testTracesDir, 'traces')]
    for (const root of roots) {
      mkdirSync(join(root, 't1'), { recursive: true })
      writeFileSync(join(root, 't1.trace.json'), '[]')
      writeFileSync(join(root, 't1', 's.jpg'), 'x')
    }
    await deleteTrace(project, 't1')
    const kept = [false, true, true]
    expect(roots.map((root) => existsSync(join(root, 't1.trace.json')))).toEqual(kept)
    expect(roots.map((root) => existsSync(join(root, 't1', 's.jpg')))).toEqual(kept)
  })
})
