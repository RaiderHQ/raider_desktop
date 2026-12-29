// Everything about testing on a phone that the rest of the app has to know: its IPC, and what
// stops when the project changes or the app quits.

import { app, type IpcMain } from 'electron'
import { onActiveProjectChange } from '../project/setActiveProject'
import { stopAppiumOnQuit } from './appiumServer'
import { checkMobileReadyHandler } from './checkMobileReady'
import { chooseAppFileHandler } from './chooseAppFile'
import { getDeviceSettingsHandler, saveDeviceSettingsHandler } from './deviceSettingsIpc'
import { listMobileDevicesHandler } from './devices'
import { cancelPrepare } from './ensureReady'
import { cancelSetup, killSetupOnQuit } from './setupAppium'
import { appiumSetupHandler, setUpAppiumHandler } from './setupIpc'

/** Events are pushed on 'mobile-event' */
export function registerMobile(ipcMain: IpcMain): void {
  const handle = (channel: string, handler: (...args: unknown[]) => unknown): void =>
    ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args))

  handle('get-device-settings', (path) => getDeviceSettingsHandler(path))
  handle('save-device-settings', (path, change) => saveDeviceSettingsHandler(path, change))
  handle('choose-app-file', (path, os) => chooseAppFileHandler(path, os))
  handle('list-mobile-devices', (os) => listMobileDevicesHandler(os))
  handle('check-mobile-ready', (path) => checkMobileReadyHandler(path))
  handle('get-appium-setup', (path) => appiumSetupHandler(path))
  handle('set-up-appium', (path) => setUpAppiumHandler(path))
  handle('cancel-appium-setup', () => cancelSetup())
  handle('cancel-mobile-prepare', () => cancelPrepare())

  // Getting a phone ready is for the project that asked
  onActiveProjectChange(() => cancelPrepare())
  // A quit can still be cancelled at before-quit
  app.on('will-quit', () => {
    cancelPrepare()
    killSetupOnQuit()
    stopAppiumOnQuit()
  })
}
