// @vitest-environment node
import { createServer, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { call, WebDriverError } from '../../../../src/main/handlers/mobile/recorder/webdriver'

let server: Server

const serve = async (answer: (response: ServerResponse) => void): Promise<void> => {
  server = createServer((_request, response) => answer(response))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  process.defaultApp = true
  vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String((server.address() as AddressInfo).port))
}
afterEach(() => {
  server.closeAllConnections()
  server.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
})

describe('call', () => {
  it('waits only so long for an answer', async () => {
    await serve(() => {})
    await expect(call('GET', '/x', undefined, { timeoutMs: 50 })).rejects.toMatchObject({
      code: 'timeout'
    })
  })

  it('also when the answer starts and never ends', async () => {
    await serve((response) => response.write('{'))
    await expect(call('GET', '/x', undefined, { timeoutMs: 50 })).rejects.toMatchObject({
      code: 'timeout'
    })
  })

  it('takes no answer without end', async () => {
    await serve((response) => {
      const part = 'x'.repeat(1024 * 1024)
      const more = (): void => {
        while (!response.destroyed)
          if (!response.write(part)) return void response.once('drain', more)
      }
      more()
    })
    await expect(call('GET', '/x')).rejects.toMatchObject({ code: 'too large' })
  })

  it('says which error Appium named, or that it was no answer', async () => {
    await serve((response) => {
      response.statusCode = 404
      response.end('{"value":{"error":"no such element","message":"m"}}')
    })
    await expect(call('GET', '/x')).rejects.toEqual(new WebDriverError('no such element', 'm'))
    server.close()
    await serve((response) => response.end('<html>'))
    await expect(call('GET', '/x')).rejects.toMatchObject({ code: 'unknown error' })
  })

  it('can be given up', async () => {
    await serve(() => {})
    const signal = AbortSignal.timeout(30)
    await expect(call('GET', '/x', undefined, { signal })).rejects.toThrow()
  })
})
