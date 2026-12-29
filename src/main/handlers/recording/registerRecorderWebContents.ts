import { webContents } from 'electron'
import { appState } from '../appState'
import { forgetPageSecrets } from './pageSecrets'
import { cancelPickMode } from './pickMode'

function registerRecorderWebContents(webContentsId: number): void {
  // Picking belongs to the old guest; end it there before the new one takes over
  if (webContentsId !== appState.recorderWebContentsId) cancelPickMode()
  appState.recorderWebContentsId = webContentsId
  const forget = (): void => {
    // Another recording may have started since
    if (appState.recorderWebContentsId === webContentsId) forgetPageSecrets()
  }
  const guest = webContents.fromId(webContentsId)
  guest?.once('render-process-gone', forget)
  guest?.once('destroyed', forget)
}

export default registerRecorderWebContents
