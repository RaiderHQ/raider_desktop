// One Appium session, with the same commands that a recorded test's Ruby sends.

import { setTimeout as sleep } from 'timers/promises'
import type { MobileOs } from '@shared/types/mobile'
import type { MobileDirection, Rect } from '../../../../shared/types/mobileScreen'
import { foundText, type FoundText } from '../../../../shared/foundText'
import type { ElementTarget } from '../../../../shared/types/step'
import {
  containerQuery,
  mobileQuery,
  scrollQuery,
  type MobileQuery
} from '../../../../shared/mobileLocators'
import type { LivePhone } from './locate'
import { readTree, type ScreenTree } from './tree'
import { call, isOver, WebDriverError, type CallOptions } from './webdriver'

// Building what controls an iPhone can take minutes the first time
const SESSION_MS = 10 * 60_000
const SETTLE_MS = 5000
const SETTLE_PAUSE_MS = 150
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf'
// GestureHelper's
const SWIPE_PERCENT = 0.75

const elementId = (value: unknown): string => {
  const id = (value as Record<string, unknown> | null)?.[ELEMENT_KEY]
  if (typeof id !== 'string') throw new WebDriverError('unknown error', 'Not an element')
  return id
}

const queryOf = (target: ElementTarget): MobileQuery => {
  const query = mobileQuery(target)
  if (!query) throw new WebDriverError('invalid selector', 'Not an element of a phone')
  return query
}

interface Size {
  width: number
  height: number
}
interface Picture extends Size {
  image: string
}

interface Shown {
  /** Null when it can't be read, or doesn't belong to the picture */
  tree: ScreenTree | null
  picture: Picture
  problem?: unknown
  /** The phone lies on its side in one of the two and stands in the other */
  turned?: boolean
}

// An unfolded phone is nearly square: the bars at its edges, which only the picture has, decide
// which side is the longer one
const LONGER = 1.1

function isTurned(a: Size, b: Size): boolean {
  const lies = ({ width, height }: Size): boolean => width > height * LONGER
  const stands = ({ width, height }: Size): boolean => height > width * LONGER
  return (lies(a) && stands(b)) || (stands(a) && lies(b))
}

export class Phone implements LivePhone {
  private constructor(
    readonly os: MobileOs,
    private readonly id: string,
    private readonly signal?: AbortSignal
  ) {}

  static async open(os: MobileOs, capabilities: Record<string, unknown>): Promise<Phone> {
    const body = { capabilities: { alwaysMatch: capabilities, firstMatch: [{}] } }
    const value = await call('POST', '/session', body, { timeoutMs: SESSION_MS })
    const { sessionId } = (value ?? {}) as { sessionId?: unknown }
    if (typeof sessionId !== 'string') throw new WebDriverError('unknown error', 'No session')
    return new Phone(os, sessionId)
  }

  /** The same phone, whose commands are given up as soon as `signal` says so */
  until(signal: AbortSignal): Phone {
    return new Phone(this.os, this.id, signal)
  }

  private send(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: object,
    options?: CallOptions
  ): Promise<unknown> {
    const session = `/session/${encodeURIComponent(this.id)}`
    return call(method, session + path, body, { signal: this.signal, ...options })
  }

  private element(id: string, path: string): string {
    return `/element/${encodeURIComponent(id)}${path}`
  }

  private run(script: string, argument: object): Promise<unknown> {
    return this.send('POST', '/execute/sync', { script, args: [argument] })
  }

  async close(timeoutMs = 30_000): Promise<void> {
    await this.send('DELETE', '', undefined, { timeoutMs })
  }

  /**
   * The screen once it stays the same, or after a few seconds for one that never does. The
   * picture and the tree show the same moment: what closes in between, such as an alert Appium
   * answers by itself, would otherwise still take the clicks. Without a tree when it can't be read.
   * `atOnce` takes it as it is now: what is wanted on it can go away soon.
   */
  async screen({ atOnce = false } = {}): Promise<Shown> {
    let problem: unknown
    const source = async (): Promise<string | null> => {
      try {
        return String(await this.send('GET', '/source'))
      } catch (error) {
        if (isOver(error)) throw error
        problem = error
        return null
      }
    }
    const deadline = Date.now() + SETTLE_MS
    if (!atOnce) await sleep(SETTLE_PAUSE_MS)
    let last = await source()
    let picture: Picture
    for (;;) {
      picture = await this.picture()
      if (last === null || atOnce) break
      await sleep(SETTLE_PAUSE_MS)
      const next = await source()
      if (next === last) break
      last = next
      if (Date.now() >= deadline) break
    }
    if (last === null) return { tree: null, picture, problem }
    try {
      const tree = readTree(last, this.os)
      if (isTurned(tree, picture)) {
        const turned = new WebDriverError('picture turned', 'The picture is from before a turn')
        return { tree: null, picture, problem: turned, turned: true }
      }
      if (this.os === 'ios') return { tree, picture }
      // Android's elements are where they are in the picture. The size its tree gives leaves out
      // the bars at the edges once the phone was turned
      const { width, height } = picture
      return { tree: { ...tree, width, height }, picture }
    } catch (error) {
      return { tree: null, picture, problem: error }
    }
  }

  private async picture(): Promise<Picture> {
    const png = String(await this.send('GET', '/screenshot')).replace(/\s/g, '')
    if (!/^[A-Za-z0-9+/]+=*$/.test(png)) throw new WebDriverError('unknown error', 'No picture')
    // A PNG starts with its size
    const start = Buffer.from(png.slice(0, 32), 'base64')
    if (start.length < 24) throw new WebDriverError('unknown error', 'No picture')
    const [width, height] = [start.readUInt32BE(16), start.readUInt32BE(20)]
    return { image: `data:image/png;base64,${png}`, width, height }
  }

  async findAll({ using, value }: MobileQuery): Promise<string[]> {
    const found = await this.send('POST', '/elements', { using, value })
    return Array.isArray(found) ? found.map(elementId) : []
  }

  async find(target: ElementTarget): Promise<string> {
    const { using, value } = queryOf(target)
    return elementId(await this.send('POST', '/element', { using, value }))
  }

  async rect(id: string): Promise<Rect> {
    return (await this.send('GET', this.element(id, '/rect'))) as Rect
  }

  async text(id: string): Promise<FoundText> {
    const text = await this.send('GET', this.element(id, '/text'))
    return foundText(typeof text === 'string' ? text : '')
  }

  async isVisible(id: string): Promise<boolean> {
    return (await this.send('GET', this.element(id, '/displayed'))) === true
  }

  async isEnabled(id: string): Promise<boolean> {
    return (await this.send('GET', this.element(id, '/enabled'))) === true
  }

  async tap(id: string): Promise<void> {
    await this.send('POST', this.element(id, '/click'), {})
  }

  async clear(id: string): Promise<void> {
    await this.send('POST', this.element(id, '/clear'), {})
  }

  /** Always sent as sensitive: nothing anyone types belongs in Appium's log */
  async type(id: string, text: string): Promise<void> {
    await this.send('POST', this.element(id, '/value'), { text }, { sensitive: true })
  }

  /** Android only: closes the keyboard, if one is open. 'stuck' when it stays open. */
  async hideKeyboard(): Promise<'closed' | 'none' | 'stuck'> {
    try {
      return (await this.run('mobile: hideKeyboard', {})) === true ? 'closed' : 'none'
    } catch (error) {
      if (!(error instanceof WebDriverError) || isOver(error)) throw error
      return 'stuck'
    }
  }

  async swipe(direction: MobileDirection, element: string | null): Promise<void> {
    if (this.os === 'ios') {
      await this.run('mobile: swipe', { direction, ...(element && { element }) })
    } else {
      await this.run('mobile: swipeGesture', {
        elementId: element,
        direction,
        percent: SWIPE_PERCENT
      })
    }
  }

  async scrollTo(target: ElementTarget, container?: ElementTarget): Promise<void> {
    if (this.os === 'ios') {
      await this.run('mobile: scrollToElement', { elementId: await this.find(target) })
      return
    }
    const query = scrollQuery(target)
    if (!query) throw new WebDriverError('invalid selector', 'Cannot scroll to this')
    const list = container && containerQuery(container)
    const [found] = list ? await this.findAll(list) : []
    if (container && !found) throw new WebDriverError('no such element', 'No list to scroll')
    await this.run('mobile: scroll', {
      ...(found && { elementId: found }),
      strategy: query.using,
      selector: query.value
    })
  }

  async back(): Promise<void> {
    await this.send('POST', '/back', {})
  }
}
