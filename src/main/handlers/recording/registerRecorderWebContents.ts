import { webContents } from 'electron'
import { appState } from '../appState'
import { forgetPageSecrets } from './pageSecrets'
import { cancelPickMode } from './pickMode'

const watched = new WeakSet<Electron.WebContents>()

function registerRecorderWebContents(webContentsId: number): void {
  // Picking belongs to the old guest; end it there before the new one takes over
  if (webContentsId !== appState.recorderWebContentsId) cancelPickMode()
  appState.recorderWebContentsId = webContentsId
  const guest = webContents.fromId(webContentsId)
  // It registers again at every page it loads
  if (!guest || watched.has(guest)) return
  watched.add(guest)
  const forget = (): void => {
    // Another recording may have started since
    if (appState.recorderWebContentsId === webContentsId) forgetPageSecrets()
  }
  guest.on('render-process-gone', forget)
  guest.on('destroyed', forget)
}

export default registerRecorderWebContents
