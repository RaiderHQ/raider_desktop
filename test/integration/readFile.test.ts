// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import readFile from '../../src/main/handlers/io/readFile'

vi.mock('electron', () => ({ app: { getPath: (): string => '' } }))

const read = (file: string): ReturnType<typeof readFile> => readFile({} as IpcMainInvokeEvent, file)
let dir: string

beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), 'read-file-'))))
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('readFile', () => {
  it('tells a file it may not read from one that is not there', async () => {
    await writeFile(join(dir, 'run.json'), '{}')
    expect(await read(join(dir, 'run.json'))).toMatchObject({ success: true, data: '{}' })
    expect(await read('/Volumes/work/shop/raider-results/run.json')).toMatchObject({
      success: false,
      notAllowed: true
    })
    expect(await read(join(dir, 'gone.json'))).not.toHaveProperty('notAllowed')
  })
})
