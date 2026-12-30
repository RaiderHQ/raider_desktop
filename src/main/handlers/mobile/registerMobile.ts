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
import { getIphoneSettingsHandler, saveIphoneChoiceHandler } from './iphone/iphoneIpc'
import { agreeToIphone } from './iphone/prepareIphone'
import {
  actOnPhone,
  finishPhoneAction,
  inspectOnPhone,
  phoneAttributes,
  phoneTree,
  proveOnPhone,
  searchOnPhone,
  stopPhoneOnQuit,
  stopPhoneRecording
} from './recorder/recorder'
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
  handle('get-iphone-settings', (path) => getIphoneSettingsHandler(path))
  handle('save-iphone-choice', (path, change) => saveIphoneChoiceHandler(path, change))
  handle('answer-iphone-question', (id) => agreeToIphone(id))
  handle('check-mobile-ready', (path) => checkMobileReadyHandler(path))
  handle('get-appium-setup', (path) => appiumSetupHandler(path))
  handle('set-up-appium', (path) => setUpAppiumHandler(path))
  handle('cancel-appium-setup', () => cancelSetup())
  handle('cancel-mobile-prepare', () => cancelPrepare())
  handle('mobile-recording-action', (revision, action) => actOnPhone(revision, action))
  handle('finish-phone-action', () => finishPhoneAction())
  handle('inspect-phone-element', (revision, which) => inspectOnPhone(revision, which))
  handle('prove-phone-option', (revision, element, option) =>
    proveOnPhone(revision, element, option)
  )
  handle('search-phone-elements', (revision, text) => searchOnPhone(revision, text))
  handle('get-phone-tree', (revision) => phoneTree(revision))
  handle('get-phone-attributes', (revision, element) => phoneAttributes(revision, element))

  // Getting a phone ready, and recording on it, is for the project that asked
  onActiveProjectChange(() => {
    cancelPrepare()
    void stopPhoneRecording()
  })
  // A quit can still be cancelled at before-quit
  app.on('will-quit', (event) => {
    cancelPrepare()
    // Before Appium itself: it can be the user's own, which would keep the session
    if (stopPhoneOnQuit(() => app.quit())) {
      event.preventDefault()
      return
    }
    killSetupOnQuit()
    stopAppiumOnQuit()
  })
}
