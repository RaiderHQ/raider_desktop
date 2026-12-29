// What the recorder's channels do when it is a phone that is recorded.
import { EventEmitter } from 'events'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  phone: false,
  stop: vi.fn(async () => {}),
  replayOnPhone: vi.fn(async () => ({ success: true })),
  cancelOnPhone: vi.fn(),
  replayInWebview: vi.fn(async () => ({ success: true })),
  cancelWebview: vi.fn()
}))
vi.mock('../../src/main/handlers/mobile/recorder/active', () => ({
  isPhoneRecording: (): boolean => mocks.phone
}))
vi.mock('../../src/main/handlers/mobile/recorder/recorder', () => ({
  stopPhoneRecording: mocks.stop,
  replayStepsOnPhone: mocks.replayOnPhone,
  cancelPhoneReplay: mocks.cancelOnPhone,
  setPhonePick: vi.fn()
}))
vi.mock('../../src/main/handlers/recording/replayInWebview', () => ({
  default: mocks.replayInWebview,
  cancelWebviewReplay: mocks.cancelWebview
}))
vi.mock('electron', () => ({ Menu: {}, webContents: { fromId: (): undefined => undefined } }))

import { resetRecordingOnWindowLoss } from '../../src/main/handlers/recording/recordingState'
import { cancelReplay, replaySteps } from '../../src/main/handlers/recording/replay'
import stopRecordingMain from '../../src/main/handlers/recording/stopRecordingMain'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.phone = false
})

describe('a recording on a phone', () => {
  const event = {} as IpcMainInvokeEvent

  it('gets the earlier steps while it goes on, and a page otherwise', async () => {
    await replaySteps(event, [])
    expect(mocks.replayInWebview).toHaveBeenCalledWith(event, [])
    expect(mocks.replayOnPhone).not.toHaveBeenCalled()
    mocks.phone = true
    await replaySteps(event, [])
    expect(mocks.replayOnPhone).toHaveBeenCalledWith([])
    expect(mocks.replayInWebview).toHaveBeenCalledTimes(1)
  })

  it('stops doing them when they are cancelled', () => {
    expect(cancelReplay()).toEqual({ success: true })
    expect(mocks.cancelOnPhone).toHaveBeenCalledTimes(1)
    expect(mocks.cancelWebview).toHaveBeenCalledTimes(1)
  })

  it('ends when the recording is stopped', () => {
    stopRecordingMain()
    expect(mocks.stop).toHaveBeenCalledTimes(1)
  })

  it('ends when its window closes, crashes or loads another page', () => {
    const webContents = new EventEmitter()
    const win = Object.assign(new EventEmitter(), { webContents })
    const onReset = vi.fn()
    resetRecordingOnWindowLoss(win as unknown as BrowserWindow, onReset)
    webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(mocks.stop).not.toHaveBeenCalled()
    webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    webContents.emit('render-process-gone')
    win.emit('closed')
    expect(mocks.stop).toHaveBeenCalledTimes(3)
    expect(onReset).toHaveBeenCalledTimes(3)
  })
})
