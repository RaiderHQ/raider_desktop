// An Appium on this computer that answers like the real one, for the recorder's tests: its
// screens are real element trees (test/fixtures/mobile), and it logs in with the demo password.

import { createServer, type IncomingMessage, type Server } from 'http'
import { readFileSync } from 'fs'
import type { AddressInfo } from 'net'
import { join } from 'path'
import { JSDOM } from 'jsdom'
import { crc32, deflateSync } from 'zlib'

const FIXTURES = join(__dirname, '..', 'fixtures', 'mobile')
const KEY = 'element-6066-11e4-a52e-4f735466cecf'
// An iPhone's picture has more pixels than its elements' positions have points
const IOS_SCALE = 3

const pictures = new Map<string, string>()
/** A black picture of this size, as Appium sends one */
export function png(width: number, height: number): string {
  const size = `${width}x${height}`
  const known = pictures.get(size)
  if (known) return known
  const chunk = (type: string, data: Buffer): Buffer => {
    const named = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    check.writeUInt32BE(crc32(named))
    return Buffer.concat([length, named, check])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // One bit for each pixel
  header[8] = 1
  const picture = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((1 + Math.ceil(width / 8)) * height))),
    chunk('IEND', Buffer.alloc(0))
  ]).toString('base64')
  pictures.set(size, picture)
  return picture
}

export const DEMO = { user: 'bob@example.com', password: 'password123' }

export const fixture = (name: string): string =>
  readFileSync(join(FIXTURES, `${name}.xml`), 'utf-8')

export interface Received {
  method: string
  /** Without the session */
  path: string
  body: Record<string, unknown>
  sensitive: boolean
}

export interface FakeAppium {
  port: number
  received: Received[]
  /** Changes the screen, as an app does by itself */
  show(xml: string): void
  close(): Promise<void>
  /** Every answer waits for this long */
  delayMs: number
  sessions: number
  /** The most there were at once: a phone has room for one */
  mostSessions: number
  /** Asked first: what it answers is sent, and nothing (undefined) leaves it to the fake */
  answer: (request: Received) => unknown
}

type Os = 'ios' | 'android'

/** An answer with an error; the message is WebDriver's word for it, unless `details` say more */
export class NotFound extends Error {
  constructor(
    readonly code: string,
    details = code
  ) {
    super(details)
  }
}

export async function startFakeAppium(
  os: Os,
  { port = 0, first = os === 'ios' ? 'ios-login' : 'and-login' } = {}
): Promise<FakeAppium> {
  const { DOMParser, XPathResult } = new JSDOM('').window
  let screen = ''
  let typed: Record<string, string> = {}
  let elements = new Map<string, Element>()
  let doc: Document
  let made = 0

  const idOf = (element: Element): string =>
    element.getAttribute(os === 'ios' ? 'name' : 'resource-id') ?? ''
  const show = (xml: string): void => {
    screen = xml
    doc = new DOMParser().parseFromString(xml, 'text/xml')
    // The driver's own queries start inside this element
    if (os === 'ios') doc.replaceChild(doc.documentElement.firstElementChild!, doc.documentElement)
    elements = new Map()
    for (const element of Array.from(doc.getElementsByTagName('*'))) {
      const text = typed[idOf(element)]
      if (text !== undefined) element.setAttribute(os === 'ios' ? 'value' : 'text', text)
    }
  }
  const source = (): string => {
    const xml = doc.documentElement.outerHTML
    return os === 'ios' ? `<?xml version="1.0"?>\n<AppiumAUT>${xml}</AppiumAUT>` : xml
  }
  const picture = (): string => {
    const shown = doc.documentElement
    const [width, height] = ['width', 'height'].map((name) => Number(shown.getAttribute(name)))
    return os === 'ios' ? png(width * IOS_SCALE, height * IOS_SCALE) : png(width, height)
  }
  const all = (test: (element: Element) => boolean): Element[] =>
    Array.from(doc.getElementsByTagName('*')).filter(test)
  const unquote = (text: string): string => text.replace(/\\(["\\])/g, '$1')

  const find = (using: string, value: string): Element[] => {
    switch (using) {
      case 'accessibility id':
        return all((e) => e.getAttribute(os === 'ios' ? 'name' : 'content-desc') === value)
      case 'id':
        return all((e) => e.getAttribute('resource-id') === value)
      case '-android uiautomator': {
        const found = value.match(
          /^new UiSelector\(\)\.(text|resourceId)\("(.*?)"\)(?:\.className\("(.*)"\))?$/s
        )
        if (!found) throw new Error(`Not understood: ${value}`)
        const [, method, text, type] = found
        const attribute = method === 'text' ? 'text' : 'resource-id'
        return all(
          (e) =>
            e.getAttribute(attribute) === unquote(text) &&
            (type === undefined || e.getAttribute('class') === type)
        )
      }
      case '-ios predicate string': {
        const found = value.match(/^(?:type == "(\w+)" AND )?label == "(.*)"$/s)
        if (!found) throw new Error(`Not understood: ${value}`)
        const [, type, text] = found
        return all(
          (e) =>
            e.getAttribute('label') === unquote(text) && (type === undefined || e.tagName === type)
        )
      }
      default: {
        const { ORDERED_NODE_SNAPSHOT_TYPE } = XPathResult
        const found = doc.evaluate(value, doc, null, ORDERED_NODE_SNAPSHOT_TYPE, null)
        return Array.from(
          { length: found.snapshotLength },
          (_, i) => found.snapshotItem(i) as Element
        )
      }
    }
  }
  const remember = (element: Element): object => {
    const known = [...elements].find(([, e]) => e === element)?.[0]
    const id = known ?? `element-${++made}`
    elements.set(id, element)
    return { [KEY]: id }
  }
  const rectOf = (element: Element): object => {
    const number = (name: string): number => Number(element.getAttribute(name))
    if (os === 'ios') {
      return { x: number('x'), y: number('y'), width: number('width'), height: number('height') }
    }
    const [x, y, right, bottom] = (element.getAttribute('bounds')?.match(/-?\d+/g) ?? []).map(
      Number
    )
    return { x, y, width: right - x, height: bottom - y }
  }
  const textOf = (element: Element): string =>
    (os === 'ios'
      ? element.getAttribute('value') || element.getAttribute('label')
      : element.getAttribute('text')) ?? ''

  const tap = (element: Element): void => {
    const within = (id: string): boolean => {
      for (let at: Element | null = element; at; at = at.parentElement)
        if (idOf(at) === id) return true
      return false
    }
    const rightUser = typed['username-input'] === DEMO.user
    if (within('login-button') && rightUser && typed['password-input'] === '•'.repeat(11)) {
      show(fixture(os === 'ios' ? 'ios-catalog' : 'and-catalog'))
    }
  }

  let password = ''
  const command = (method: string, path: string, body: Record<string, unknown>): unknown => {
    if (path === '/source') return source()
    if (path === '/screenshot') return picture()
    if (path === '/elements') return find(String(body.using), String(body.value)).map(remember)
    if (path === '/element') {
      const [element] = find(String(body.using), String(body.value))
      if (!element) throw new NotFound('no such element')
      return remember(element)
    }
    if (path === '/back') return show(fixture(first))
    if (path === '/execute/sync') return null
    const [, id, what] = path.match(/^\/element\/([^/]+)\/(.+)$/) ?? []
    const element = elements.get(id)
    if (!element) throw new NotFound('stale element reference')
    if (what === 'rect') return rectOf(element)
    if (what === 'text') return textOf(element)
    if (what === 'displayed') return element.getAttribute('visible') !== 'false'
    if (what === 'enabled') return element.getAttribute('enabled') !== 'false'
    if (what === 'click') return tap(element)
    const secret =
      /SecureTextField/.test(element.tagName) || element.getAttribute('password') === 'true'
    if (what === 'clear') typed[idOf(element)] = ''
    else if (what === 'value') {
      if (secret) password = String(body.text)
      typed[idOf(element)] = secret
        ? '•'.repeat(password === DEMO.password ? 11 : password.length + 20)
        : String(body.text)
    } else throw new Error(`Not understood: ${method} ${path}`)
    return show(screen)
  }

  const fake: FakeAppium = {
    port: 0,
    received: [],
    delayMs: 0,
    sessions: 0,
    mostSessions: 0,
    answer: () => undefined,
    show,
    close: () => {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    }
  }
  const answer = async (request: IncomingMessage, text: string): Promise<unknown> => {
    const { method = '', url = '' } = request
    if (url === '/status') return { ready: true, build: { version: '3.9.1' } }
    const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>
    const path = url.replace(/^\/session\/[^/]+/, '')
    const sensitive = request.headers['x-appium-is-sensitive'] === 'true'
    const received = { method, path, body, sensitive }
    fake.received.push(received)
    const told = await fake.answer(received)
    if (told !== undefined) return told
    if (url === '/session') {
      // Every session starts the app afresh
      typed = {}
      show(fixture(first))
      fake.sessions++
      fake.mostSessions = Math.max(fake.mostSessions, fake.sessions)
      return { sessionId: 'session-1', capabilities: {} }
    }
    if (method === 'DELETE' && path === '') {
      fake.sessions--
      return null
    }
    if (fake.sessions === 0) throw new NotFound('invalid session id')
    return command(method, path, body) ?? null
  }
  const server: Server = createServer((request, response) => {
    let text = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => (text += chunk))
    request.on('end', async () => {
      let status = 200
      let value: unknown
      try {
        value = await answer(request, text)
      } catch (error) {
        status = error instanceof NotFound ? 404 : 500
        const { message } = error as Error
        value = { error: error instanceof NotFound ? error.code : 'unknown error', message }
      }
      setTimeout(() => {
        response.statusCode = status
        response.end(JSON.stringify({ value }))
      }, fake.delayMs)
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  fake.port = (server.address() as AddressInfo).port
  return fake
}
