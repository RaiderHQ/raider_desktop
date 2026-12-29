import { get } from 'http'

export const APPIUM_HOST = '127.0.0.1'
// Generated projects connect here; the address isn't a project setting
export const APPIUM_PORT = 4723

/** The port in use: another one only for the end-to-end tests, never in a packaged app */
export const appiumPort = (): number =>
  (process.defaultApp &&
    process.env.NODE_ENV === 'test' &&
    Number(process.env.RAIDER_TEST_APPIUM_PORT)) ||
  APPIUM_PORT

/** What answers where the tests look for Appium: Appium, another program, or nothing */
export type PortState = 'appium' | 'other' | 'free'

const MAX_ANSWER = 64 * 1024

/**
 * An Appium's /status: the version of its build, and not `ready: false`, which one that is
 * stopping says (Appium 1 says nothing about it). Selenium's lists its nodes instead.
 */
function isAppium(body: string): boolean {
  try {
    const { value } = JSON.parse(body) as {
      value?: { ready?: unknown; build?: { version?: unknown }; nodes?: unknown }
    }
    return (
      value?.ready !== false &&
      typeof value?.build?.version === 'string' &&
      value.nodes === undefined
    )
  } catch {
    return false
  }
}

export function appiumStatus({
  port = appiumPort(),
  timeoutMs = 2000
}: { port?: number; timeoutMs?: number } = {}): Promise<PortState> {
  return new Promise((resolve) => {
    let connected = false
    const request = get({ host: APPIUM_HOST, port, path: '/status', agent: false }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => {
        body += chunk
        if (body.length > MAX_ANSWER) request.destroy()
      })
      response.on('end', () =>
        resolve(response.statusCode === 200 && isAppium(body) ? 'appium' : 'other')
      )
    })
    const timer = setTimeout(() => request.destroy(), timeoutMs)
    request.on('socket', (socket) => socket.on('connect', () => (connected = true)))
    request.on('error', () => resolve(connected ? 'other' : 'free'))
    request.on('close', () => {
      clearTimeout(timer)
      resolve(connected ? 'other' : 'free')
    })
  })
}
