import { describe, it, expect } from 'vitest'
import { toMediaUrl } from '../src/renderer/src/foundation/mediaUrl'

describe('toMediaUrl', () => {
  it('encodes the absolute path into a raider-media url', () => {
    expect(toMediaUrl('/a b/raider-results/attachments/x/clip.webm')).toBe(
      'raider-media://file/%2Fa%20b%2Fraider-results%2Fattachments%2Fx%2Fclip.webm'
    )
  })

  it('differs from one run to the next, for the same file', () => {
    const [first, second] = ['T10:00:00Z', 'T10:05:00Z'].map((at) => toMediaUrl('/p/1.mp4', at))
    expect(first).not.toBe(second)
    expect(new URL(first).pathname).toBe(new URL(second).pathname)
  })

  it('round-trips through URL parsing', () => {
    const p = '/tmp/p#1/raider-results/attachments/x/c?.webm'
    const u = new URL(toMediaUrl(p))
    expect(u.host).toBe('file')
    expect(decodeURIComponent(u.pathname.slice(1))).toBe(p)
  })
})
