import { describe, expect, it } from 'vitest'
import { plainTestName } from '@shared/testName'

describe('plainTestName', () => {
  it.each([
    ['Check the price Check the price', 'Check the price'],
    ['Cart Cart', 'Cart'],
    ['Cart adds a product', 'Cart adds a product'],
    ['Login Login works', 'Login Login works'],
    ['CartCart', 'CartCart'],
    ['Cart', 'Cart'],
    [' ', ' '],
    ['', '']
  ])('%j is shown as %j', (full, shown) => {
    expect(plainTestName(full)).toBe(shown)
  })
})
