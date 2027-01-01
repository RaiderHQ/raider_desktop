import { describe, it, expect } from 'vitest'
import { generateProjectSpecFile } from '../src/main/codegen/testFile'

const opts = { fileRelPath: 'spec/a_spec.rb', helperPath: 'spec' }
const disablesDescribeClass = (name: string): boolean =>
  generateProjectSpecFile({ name, steps: [] }, opts).includes('RSpec/DescribeClass')

describe('describe name that reads like a constant', () => {
  it('checks 10,000 capitals followed by a space in under 0.1 seconds', () => {
    const start = performance.now()
    const result = disablesDescribeClass('A'.repeat(10000) + ' ')
    expect(performance.now() - start).toBeLessThan(100)
    expect(result).toBe(true)
  })

  it('still accepts constants', () => {
    for (const name of ['Login', 'LoginPage', 'Pages::Login', '::Login', 'A'.repeat(10000)]) {
      expect(disablesDescribeClass(name), name).toBe(false)
    }
  })

  it('still rejects other names', () => {
    for (const name of ['login', 'Login page', '', 'Login::', 'Pages::login', 'Login:Page']) {
      expect(disablesDescribeClass(name), name).toBe(true)
    }
  })
})
