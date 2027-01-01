import { EventEmitter } from 'events'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  FIRST_CHECK_MS,
  installAppUpdates,
  type AppUpdates
} from '../../src/main/handlers/updates/appUpdates'

class FakeUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  checkForUpdates = vi.fn(async () => null)
  downloadUpdate = vi.fn(async () => [])
  quitAndInstall = vi.fn()
}

const YES = 0
const LATER = 1
let updater: FakeUpdater
let updates: AppUpdates
let recording: boolean
let win: { isDestroyed: () => boolean; close: ReturnType<typeof vi.fn> } | null
const app = { quit: vi.fn() }
const showMessageBox = vi.fn()

const answer = (response: number): unknown => showMessageBox.mockResolvedValue({ response })
const happens = async (event: string, value: unknown = { version: '4.1.0' }): Promise<void> => {
  updater.emit(event, value)
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  updater = new FakeUpdater()
  recording = false
  win = { isDestroyed: (): boolean => false, close: vi.fn() }
  updates = installAppUpdates({
    app,
    dialog: { showMessageBox } as never,
    updater: updater as never,
    getWindow: () => win as never,
    isRecording: () => recording
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('app updates', () => {
  it('looks once, after the start', async () => {
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS * 100)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
  })

  it('downloads nothing before a yes', async () => {
    expect(updater.autoDownload).toBe(false)
    answer(LATER)
    await happens('update-available')
    expect(showMessageBox.mock.calls[0][1].message).toBe('Ruby Raider 4.1.0 is available')
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    answer(YES)
    await happens('update-available')
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('closes the window first, and installs once it is closed', async () => {
    answer(YES)
    await happens('update-downloaded')
    expect(win!.close).toHaveBeenCalledTimes(1)
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    expect(updates.installIfAsked()).toBe(true)
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('leaves it for when the app quits after Later', async () => {
    answer(LATER)
    await happens('update-downloaded')
    expect(win!.close).not.toHaveBeenCalled()
    expect(updates.installIfAsked()).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(true)
  })

  it('forgets the restart when someone cancels to keep unsaved changes', async () => {
    answer(YES)
    await happens('update-downloaded')
    updates.cancelRestart()
    expect(updates.installIfAsked()).toBe(false)
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('asks nothing while recording or without a window', async () => {
    recording = true
    await happens('update-available')
    await happens('update-downloaded')
    recording = false
    win = null
    await happens('update-available')
    expect(showMessageBox).not.toHaveBeenCalled()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
  })

  it('stays quiet when the check fails, and speaks up when a download does', async () => {
    await happens('error', new Error('offline'))
    expect(showMessageBox).not.toHaveBeenCalled()
    answer(YES)
    await happens('update-available')
    await happens('error', new Error('connection lost'))
    expect(showMessageBox.mock.calls[1][1].message).toBe('The update could not be downloaded')
  })

  it('quits when installing fails, because no window is left', async () => {
    answer(YES)
    await happens('update-downloaded')
    updates.installIfAsked()
    await happens('error', new Error('no permission'))
    expect(app.quit).toHaveBeenCalledTimes(1)
  })
})
