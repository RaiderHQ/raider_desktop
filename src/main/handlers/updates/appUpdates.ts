import type { App, BrowserWindow, Dialog } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { englishText } from '../../../shared/describeStepEnglish'
import { safeError } from '../../utils/safeLog'

/** Long enough for the window to be up, so the question doesn't come before the app */
export const FIRST_CHECK_MS = 10_000

interface AppUpdatesOptions {
  app: Pick<App, 'quit'>
  dialog: Pick<Dialog, 'showMessageBox'>
  updater: Pick<
    AppUpdater,
    | 'autoDownload'
    | 'autoInstallOnAppQuit'
    | 'on'
    | 'checkForUpdates'
    | 'downloadUpdate'
    | 'quitAndInstall'
  >
  getWindow: () => BrowserWindow | null | undefined
  isRecording: () => boolean
}

export interface AppUpdates {
  /** All windows are closed. True when that was for a restart, so the caller must not quit itself */
  installIfAsked: () => boolean
  /** The close was cancelled, for example to keep unsaved changes: no restart later either */
  cancelRestart: () => void
}

/**
 * Looks once per start for a newer release on GitHub. Nothing is downloaded before a yes.
 * A downloaded update is installed on Restart now, or else when the app quits.
 * Restarting closes the window first, so a recording is saved and unsaved changes are asked about.
 */
export function installAppUpdates({
  app,
  dialog,
  updater,
  getWindow,
  isRecording
}: AppUpdatesOptions): AppUpdates {
  let downloading = false
  let restarting = false
  let installing = false

  const ask = async (message: string, detail: string, yes: string): Promise<boolean> => {
    const win = getWindow()
    // A question over a recording would get in its way. The next start, or quitting, makes up for it
    if (!win || win.isDestroyed() || isRecording()) return false
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      message,
      detail,
      buttons: [yes, englishText('updates.later')],
      defaultId: 0,
      cancelId: 1
    })
    return response === 0
  }

  const failed = (error: unknown): void => {
    safeError('Updating the app failed:', error)
    // The windows are gone already, so without this the app would go on without one
    if (installing) {
      installing = false
      app.quit()
      return
    }
    // Being offline at the start is no reason for a message. A download someone asked for is
    if (!downloading) return
    downloading = false
    const win = getWindow()
    if (!win || win.isDestroyed()) return
    void dialog.showMessageBox(win, {
      type: 'warning',
      message: englishText('updates.failed'),
      detail: englishText('updates.failedDetail'),
      buttons: [englishText('updates.ok')]
    })
  }

  const installIfAsked = (): boolean => {
    if (!restarting) return false
    restarting = false
    installing = true
    updater.quitAndInstall()
    return true
  }

  updater.autoDownload = false
  updater.autoInstallOnAppQuit = true
  // Also hears what the calls below reject with, so those need no message of their own
  updater.on('error', failed)
  updater.on('update-available', async ({ version }) => {
    if (
      !(await ask(
        englishText('updates.available', { version }),
        englishText('updates.availableDetail'),
        englishText('updates.download')
      ))
    )
      return
    downloading = true
    updater.downloadUpdate().catch(() => {})
  })
  updater.on('update-downloaded', async ({ version }) => {
    downloading = false
    if (
      !(await ask(
        englishText('updates.ready', { version }),
        englishText('updates.readyDetail'),
        englishText('updates.restart')
      ))
    )
      return
    restarting = true
    const win = getWindow()
    if (win && !win.isDestroyed()) win.close()
    else installIfAsked()
  })

  setTimeout(() => void updater.checkForUpdates().catch(() => {}), FIRST_CHECK_MS)

  return {
    installIfAsked,
    cancelRestart: (): void => {
      restarting = false
    }
  }
}
