import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { guests } = vi.hoisted(() => ({ guests: new Map<number, unknown>() }))
vi.mock('electron', () => ({
  app: { getPath: (): string => '/tmp', isPackaged: false },
  BrowserWindow: class {},
  Menu: {},
  webContents: { fromId: (id: number): unknown => guests.get(id) }
}))
vi.mock('../../src/main/handlers/mobile/recorder/recorder', () => ({
  setPhonePick: vi.fn(),
  startPhoneRecording: vi.fn(),
  stopPhoneRecording: vi.fn()
}))

import { appState } from '../../src/main/handlers/appState'
import setActiveProject from '../../src/main/handlers/project/setActiveProject'
import { isPasswordField, pageSecrets } from '../../src/main/handlers/recording/pageSecrets'
import { resetRecordingOnWindowLoss } from '../../src/main/handlers/recording/recordingState'
import registerRecorderWebContents from '../../src/main/handlers/recording/registerRecorderWebContents'
import startRecordingMain from '../../src/main/handlers/recording/startRecordingMain'
import stopRecordingMain from '../../src/main/handlers/recording/stopRecordingMain'
import type { ElementTarget } from '../../src/shared/types/step'

const element: ElementTarget = { strategy: 'id', value: 'pw' }
const guest = (id: number): EventEmitter => {
  const contents = new EventEmitter()
  guests.set(id, contents)
  registerRecorderWebContents(id)
  return contents
}

describe('what a website recording knows of its passwords', () => {
  beforeEach(() => {
    appState.mainWindow = null
    appState.sessionUrl = 'https://shop.test/'
    appState.recorderWebContentsId = null
    pageSecrets().addSteps([{ id: 't', kind: 'type', element, text: '', secret: true }], {})
    expect(isPasswordField({ element })).toBe(true)
  })

  it.each<[string, () => unknown]>([
    // Cancelling one stops it too
    ['it stops', stopRecordingMain],
    ['another starts', (): unknown => startRecordingMain()],
    ['the project changes', (): unknown => setActiveProject(null)],
    ['its page crashes', (): unknown => guest(1).emit('render-process-gone')],
    ['its page goes away', (): unknown => guest(1).emit('destroyed')],
    [
      'the window crashes',
      (): void => {
        const window = Object.assign(new EventEmitter(), { webContents: new EventEmitter() })
        resetRecordingOnWindowLoss(window as never, vi.fn())
        window.webContents.emit('render-process-gone')
      }
    ]
  ])('is gone when %s', async (_when, happens) => {
    await happens()
    expect(isPasswordField({ element })).toBe(false)
  })

  it('watches a page once, though it registers at every load', () => {
    const contents = guest(1)
    for (let load = 0; load < 12; load++) registerRecorderWebContents(1)
    expect(contents.listenerCount('render-process-gone')).toBe(1)
    expect(contents.listenerCount('destroyed')).toBe(1)
    // It can crash again after a reload
    contents.emit('render-process-gone')
    pageSecrets().addSteps([{ id: 't', kind: 'type', element, text: '', secret: true }], {})
    contents.emit('render-process-gone')
    expect(isPasswordField({ element })).toBe(false)
  })

  it('stays when the page of an earlier one goes away', () => {
    const earlier = guest(1)
    guest(2)
    earlier.emit('destroyed')
    expect(isPasswordField({ element })).toBe(true)
  })
})
