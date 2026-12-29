import { describe, it, expect } from 'vitest'
import { recordedTestForFile, stepsForFile } from '@foundation/recordedTestForFile'
import type { Test } from '@foundation/Types/test'

const make = (id: string, over: Partial<Test>): Test =>
  ({ id, name: id, steps: [], ownership: 'recorded', ...over }) as Test


describe('recordedTestForFile', () => {
  it('matches a recorded test by file, ignoring a leading ./', () => {
    const t = make('t1', { file: 'spec/a_spec.rb' })
    expect(recordedTestForFile([t], './spec/a_spec.rb')).toBe(t)
  })

  it('ignores code tests and other files', () => {
    const code = make('t2', { file: 'spec/a_spec.rb', ownership: 'code' })
    const other = make('t3', { file: 'spec/b_spec.rb' })
    expect(recordedTestForFile([code, other], 'spec/a_spec.rb')).toBeUndefined()
    expect(recordedTestForFile([other], undefined)).toBeUndefined()
  })
})

describe('stepsForFile', () => {
  it('has the steps of a test that was edited by hand since', () => {
    const steps = [{ id: 'a', kind: 'back' }] as Test['steps']
    const edited = make('t1', { file: './spec/a.rb', ownership: 'codeOwnedWasRecorded', steps })
    expect(stepsForFile([edited, make('t2', { file: 'spec/b.rb' })], 'spec/a.rb')).toEqual(steps)
    expect(stepsForFile([edited], undefined)).toEqual([])
  })
})
