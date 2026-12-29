// Talks to Appium on this computer, and to nothing else.

import { request } from 'http'
import { APPIUM_HOST, appiumPort } from '../appiumStatus'

/** Appium said no; `code` is WebDriver's word for why, such as 'no such element' */
export class WebDriverError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

// What Android's driver says for good once its part on the phone has stopped
const STOPPED = 'the instrumentation process is not running'

/** The session is gone, or Appium is; anything else may work the next time */
export const isOver = (error: unknown): boolean =>
  error instanceof WebDriverError
    ? error.code === 'invalid session id' || error.message.includes(STOPPED)
    : typeof (error as NodeJS.ErrnoException)?.syscall === 'string' ||
      (error as NodeJS.ErrnoException)?.code === 'ECONNRESET'

export interface CallOptions {
  /** The body holds a password: Appium then leaves it out of its own log */
  sensitive?: boolean
  timeoutMs?: number
  signal?: AbortSignal
}

// A screen's picture is a few MB
const MAX_ANSWER = 64 * 1024 * 1024
const TIMEOUT_MS = 90_000

/** `value` of the answer. The path is always built in main; what is typed goes in the body. */
export function call(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: object,
  { sensitive = false, timeoutMs = TIMEOUT_MS, signal }: CallOptions = {}
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const data = body && Buffer.from(JSON.stringify(body))
    const sent = request(
      {
        host: APPIUM_HOST,
        port: appiumPort(),
        method,
        path,
        agent: false,
        signal,
        headers: {
          ...(data && { 'Content-Type': 'application/json; charset=utf-8' }),
          ...(data && { 'Content-Length': data.length }),
          ...(sensitive && { 'X-Appium-Is-Sensitive': 'true' })
        }
      },
      (response) => {
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_ANSWER) sent.destroy(new WebDriverError('too large', 'Too large'))
          else chunks.push(chunk)
        })
        response.on('error', reject)
        response.on('end', () => {
          clearTimeout(timer)
          try {
            const { value } = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
              value: unknown
            }
            if (response.statusCode === 200) return resolve(value)
            const { error, message } = (value ?? {}) as { error?: unknown; message?: unknown }
            return reject(new WebDriverError(String(error), String(message)))
          } catch {
            return reject(new WebDriverError('unknown error', 'Not an answer'))
          }
        })
      }
    )
    const timer = setTimeout(
      () => sent.destroy(new WebDriverError('timeout', `No answer to ${method}`)),
      timeoutMs
    )
    sent.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    sent.end(data)
  })
}
