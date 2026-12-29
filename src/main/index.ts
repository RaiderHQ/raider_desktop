import { app, BrowserWindow, ipcMain, session } from 'electron'
import { existsSync } from 'fs'
import { safeError } from './utils/safeLog'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { setMainWindow, appState } from './handlers/appState'
import { getLongshipConfig, setLongshipConfig, LongshipConfig } from './handlers/longship/longshipConfig'
import type { Test } from '@foundation/Types/test'
import type { TestData } from '@foundation/Types/testData'
import type { TraceStep } from '@foundation/Types/traceStep'
import selectFolder from './handlers/project/selectFolder'
import readDirectory from './handlers/io/readDirectory'
import runRubyRaider from './handlers/project/runRubyRaider'
import {
  createQuickProject,
  isQuickProject,
  listQuickProjects,
  saveQuickProjectTo
} from './handlers/project/quickProject'
import readFile from './handlers/io/readFile'
import readImage from './handlers/io/readImage'
import { openReport, reportExists } from './handlers/openReport'
import { registerMediaScheme, registerMediaHandler } from './handlers/media/mediaProtocol'
import { installPermissionHandlers, installWindowGuards } from './windowGuards'
import { RECORDER_PARTITION } from '../shared/recorderSession'
import { RECORDER_PRELOAD } from './handlers/recording/startRecordingMain'
import editFile from './handlers/io/editFile'
import {
  copyProjectEntry,
  createProjectEntry,
  duplicateProjectEntry,
  renameProjectEntry,
  trashProjectEntry
} from './handlers/io/projectFiles'
import updateBrowserUrl from './handlers/config/updateBrowserUrl'
import updateBrowserType from './handlers/config/updateBrowserType'
import runCommand from './handlers/testing/runCommand'
import isRubyInstalled from './handlers/ruby/isRubyInstalled'
import isRbenvRubyInstalled from './handlers/ruby/isRbenvRubyInstalled'
import isRvmRubyInstalled from './handlers/ruby/isRvmRubyInstalled'
import isSystemRubyInstalled from './handlers/ruby/isSystemRubyInstalled'
import installRbenvAndRuby from './handlers/ruby/installRbenvAndRuby'
import installGems from './handlers/ruby/installGems'
import {
  getProjectLayoutHandler,
  listProjectTestsHandler,
  openCodeTestHandler,
  recordOverExampleHandler
} from './handlers/tests/projectTestIpc'
import { prepareTestRun } from './handlers/testing/prepareRuns'
import { mapFailedStepHandler } from './handlers/tests/mapFailedStep'
import { runTestHandler } from './handlers/testing/runProjectTests'
import getTests from './handlers/getTests'
import { registerRunIpc } from './handlers/run/runIpc'
import { registerMobileSetupIpc } from './handlers/mobile/setupIpc'
import { cancelPrepare } from './handlers/mobile/ensureReady'
import { stopAppiumOnQuit } from './handlers/mobile/appiumServer'
import { killSetupOnQuit } from './handlers/mobile/setupAppium'
import { registerSchedulesIpc } from './handlers/schedules/schedulesIpc'
import { openTraceFromDialog, registerTraceIpc } from './handlers/trace/traceIpc'
import { makeBaselineConfirm } from './handlers/results/baselineConfirm'
import { acceptBaseline } from './handlers/results/acceptBaseline'
import {
  installAppMenu,
  setRecentProjectsMenu,
  setRecordingMenuState,
  withLiveWindow
} from './appMenu'
import {
  installRecordingState,
  resetRecordingOnWindowLoss
} from './handlers/recording/recordingState'
import { killActiveRun } from './handlers/run/runner'
import exportTest from './handlers/io/exportTest'
import exportProject from './handlers/io/exportProject'
import importProject from './handlers/io/importProject'
import importTest from './handlers/io/importTest'
import { setTestTags } from './handlers/tests/setTestTags'
import deleteTest from './handlers/deleteTest'
import { pasteTestFile, readTestFile, trashTest } from './handlers/tests/testFileActions'
import recorderEvent, { RecorderEventData } from './handlers/recording/recorderEvent'
import {
  handleRecorderPickCancelled,
  handleRecorderPicked,
  handleSetPickMode,
  handleShowAssertionContextMenu
} from './handlers/recording/pickMode'
import registerRecorderWebContents from './handlers/recording/registerRecorderWebContents'
import loadUrlRequest from './handlers/loadUrlRequest'
import startRecordingMain from './handlers/recording/startRecordingMain'
import replayStepsAndRecord from './handlers/recording/replayStepsAndRecord'
import replayInWebview, { cancelWebviewReplay } from './handlers/recording/replayInWebview'
import stopRecordingMain from './handlers/recording/stopRecordingMain'
import saveRecording from './handlers/recording/saveRecording'
import { installDocumentEdited } from './handlers/documentEdited'
import { installCloseFlush } from './handlers/recording/closeFlush'
import saveTrace from './handlers/trace/saveTrace'
import loadTrace from './handlers/trace/loadTrace'
import deleteTrace from './handlers/trace/deleteTrace'
import setActiveProject, {
  getRecorderSettings,
  onActiveProjectChange
} from './handlers/project/setActiveProject'
import { startScheduleWatcher, stopScheduleWatcher } from './handlers/schedules/scheduleWatcher'
import { upgradeRubyRaider } from './handlers/project/upgradeRubyRaider'
import {
  clearRecentProjects,
  listRecentProjects,
  recordRecentProject,
  removeRecentProject
} from './handlers/project/recentProjects'
import updateRecordingSettings from './handlers/config/updateRecordingSettings'
import { closeApp } from './handlers/closeApp'
import {
  getDeviceSettingsHandler,
  saveDeviceSettingsHandler
} from './handlers/mobile/deviceSettingsIpc'
import { checkMobileReadyHandler } from './handlers/mobile/checkMobileReady'
import { chooseAppFileHandler } from './handlers/mobile/chooseAppFile'
import { listMobileDevicesHandler } from './handlers/mobile/devices'
import { listSavedLoginsHandler, forgetSavedLoginHandler } from './handlers/logins/savedLoginsIpc'
import scaffoldGenerate from './handlers/project/scaffoldGenerate'
import updateTimeout from './handlers/config/updateTimeout'
import updateViewport from './handlers/config/updateViewport'
import updateBrowserOptions from './handlers/config/updateBrowserOptions'
import updateHeadlessMode from './handlers/config/updateHeadlessMode'
import { openDocs } from './docsLinks'
import getProjectConfig from './handlers/config/getProjectConfig'
import { spawnTerminal, writeTerminal, resizeTerminal, killTerminal } from './handlers/terminal/terminalManager'
import type { ProjectCreationOptions } from '@shared/types/projectCreationTypes'
import type { Step } from '@shared/types/step'
import { renderStep } from './codegen/steps'
import { applyUtf8Locale } from './utils/locale'

/** The recents list, or nothing: a bad file in userData must never break the app */
function safeRecentProjects(): ReturnType<typeof listRecentProjects> {
  try {
    return listRecentProjects()
  } catch (error) {
    safeError('Reading the recent projects failed:', error)
    return []
  }
}

/** Runs one change to the recents file, then rebuilds File › Open recent; a failure is logged, never thrown */
function refreshRecentProjects(change: () => void): ReturnType<typeof listRecentProjects> {
  try {
    change()
  } catch (error) {
    safeError('Updating the recent projects failed:', error)
  }
  const projects = safeRecentProjects()
  setRecentProjectsMenu(projects)
  return projects
}

const iconPath = join(
  __dirname,
  process.platform === 'darwin'
    ? '../../resources/ruby-raider.icns' // macOS
    : process.platform === 'win32'
      ? '../../resources/ruby-raider.ico' // Windows
      : '../../resources/ruby-raider.png' // Linux
)

// Set once the app is quitting, so a close held for saving a recording quits afterwards
let quitting = false

// e2e mocks replace window.api, which needs the main window without context isolation.
// Only a build made with `electron-vite build --mode e2e` allows that; any other build
// keeps isolation on whatever NODE_ENV says at runtime.
const E2E_BUILD = import.meta.env.MODE === 'e2e'

const devServerUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
const rendererFile = join(__dirname, '../renderer/index.html')
const appUrl = devServerUrl ?? pathToFileURL(rendererFile).href

function createWindow(): void {
  const newMainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: !(E2E_BUILD && process.env.NODE_ENV === 'test'),
      webviewTag: true
    }
  })

  // Set the main window instance in our app state module
  setMainWindow(newMainWindow)

  const closeOrQuit = (): void => (quitting ? app.quit() : newMainWindow.close())

  resetRecordingOnWindowLoss(newMainWindow, () => {
    appState.recording = false
    setRecordingMenuState(false)
  })

  // Closing while recording saves the recording first. The flush's close listener is
  // registered before the guard's, so the guard leaves a close the flush holds alone;
  // once the recording is saved there is nothing left for the guard to ask about.
  const guard = { markClean: (): void => {} }
  installCloseFlush(newMainWindow, ipcMain, {
    close: closeOrQuit,
    onBeforeClose: () => guard.markClean()
  })

  // Closing with unsaved changes asks first; Cancel also cancels a pending quit
  guard.markClean = installDocumentEdited(newMainWindow, ipcMain, {
    close: closeOrQuit,
    onCancel: () => {
      quitting = false
    }
  }).markClean

  // Not in e2e builds: docked DevTools take half the window, so tests would see a layout no user has
  if (is.dev && !E2E_BUILD && appState.mainWindow) {
    appState.mainWindow.webContents.openDevTools()
  }

  appState.mainWindow!.on('ready-to-show', () => {
    appState.mainWindow!.show()
  })

  installWindowGuards(appState.mainWindow!.webContents, {
    appUrl,
    recorderPreload: RECORDER_PRELOAD
  })

  if (devServerUrl) {
    appState.mainWindow!.loadURL(devServerUrl)
  } else {
    appState.mainWindow!.loadFile(rendererFile)
  }
}

registerMediaScheme()

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.ruby-raider')
  registerMediaHandler()
  installPermissionHandlers({
    app: session.defaultSession,
    recorder: session.fromPartition(RECORDER_PARTITION),
    appUrl,
    isAppContents: (contents) => contents === appState.mainWindow?.webContents
  })

  app.on('before-quit', () => {
    quitting = true
    // The run is detached in its own process group, so it would outlive the app
    killActiveRun()
  })
  // A quit can still be cancelled at before-quit (unsaved changes), so the watcher stops here
  app.on('will-quit', () => {
    stopScheduleWatcher()
    cancelPrepare()
    killSetupOnQuit()
    stopAppiumOnQuit()
  })
  // Getting a phone ready is for the project that asked
  onActiveProjectChange(() => cancelPrepare())
  // Only the open project's schedules are watched: its scheduled runs and failed-run banners
  onActiveProjectChange((projectPath) =>
    projectPath ? startScheduleWatcher(projectPath) : stopScheduleWatcher()
  )

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()
  installAppMenu(
    {
      onOpenTrace: withLiveWindow(
        () => appState.mainWindow,
        (win) => void openTraceFromDialog(win)
      ),
      // A constant string to the renderer, which acts through its own handlers (D11)
      onCommand: withLiveWindow(
        () => appState.mainWindow,
        (win, command) => win.webContents.send('menu-command', command)
      ),
      // A path main stored itself; the renderer applies its guards and opens it like a row (U8).
      // The menu is a snapshot, so a folder that went away since is dropped instead of sent.
      onOpenRecent: withLiveWindow(
        () => appState.mainWindow,
        (win, projectPath) => {
          if (existsSync(projectPath)) win.webContents.send('open-recent-project', projectPath)
          else refreshRecentProjects(() => removeRecentProject(projectPath))
        }
      ),
      onClearRecent: () => refreshRecentProjects(clearRecentProjects)
    },
    { isPackaged: app.isPackaged, recentProjects: safeRecentProjects() }
  )

  installRecordingState(ipcMain, (recording) => {
    appState.recording = recording
    setRecordingMenuState(recording)
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // --- All IPC Handlers Registered After Window Creation ---
  ipcMain.handle('select-folder', selectFolder)
  ipcMain.handle('read-directory', readDirectory)
  ipcMain.handle('open-report', (_event, projectPath: string) => openReport(projectPath))
  ipcMain.handle('report-exists', (_event, projectPath: string) => reportExists(projectPath))
  ipcMain.handle('read-file', readFile)
  ipcMain.handle('read-image', readImage)
  ipcMain.handle('edit-file', editFile)
  // The Files tab's context menu: project-relative paths only, confined to the active project
  ipcMain.handle('project-file-create', (_event, projectPath, parentRel, name, kind) =>
    createProjectEntry(projectPath, parentRel, name, kind)
  )
  ipcMain.handle('project-file-copy', (_event, projectPath, srcRel, destParentRel) =>
    copyProjectEntry(projectPath, srcRel, destParentRel)
  )
  ipcMain.handle('project-file-duplicate', (_event, projectPath, rel) =>
    duplicateProjectEntry(projectPath, rel)
  )
  ipcMain.handle('project-file-rename', (_event, projectPath, rel, name) =>
    renameProjectEntry(projectPath, rel, name)
  )
  ipcMain.handle('project-file-trash', (_event, projectPath, rel) =>
    trashProjectEntry(projectPath, rel)
  )
  ipcMain.handle(
    'run-ruby-raider',
    (
      event,
      folderPath: string,
      projectName: string,
      automation: string,
      rubyCommand: string,
      options?: ProjectCreationOptions
    ) => runRubyRaider(event, folderPath, projectName, automation, rubyCommand, options)
  )
  ipcMain.handle('create-quick-project', (_event, url: string, rubyCommand: string) =>
    createQuickProject(url, rubyCommand)
  )
  ipcMain.handle('is-quick-project', (_event, projectPath: string) => isQuickProject(projectPath))
  ipcMain.handle('list-quick-projects', () => listQuickProjects())
  ipcMain.handle('save-quick-project-to', (_event, projectPath: string, destFolder: string) =>
    saveQuickProjectTo(projectPath, destFolder)
  )
  ipcMain.handle('update-browser-url', (event, projectPath: string, url: string) =>
    updateBrowserUrl(event, projectPath, url)
  )
  ipcMain.handle('update-browser-type', (event, projectPath: string, browser: string) =>
    updateBrowserType(event, projectPath, browser)
  )
  ipcMain.handle('run-command', runCommand)
  ipcMain.handle('get-device-settings', (_event, projectPath: unknown) =>
    getDeviceSettingsHandler(projectPath)
  )
  ipcMain.handle('save-device-settings', (_event, projectPath: unknown, change: unknown) =>
    saveDeviceSettingsHandler(projectPath, change)
  )
  ipcMain.handle('check-mobile-ready', (_event, projectPath: unknown) =>
    checkMobileReadyHandler(projectPath)
  )
  ipcMain.handle('choose-app-file', (_event, projectPath: unknown, os: unknown) =>
    chooseAppFileHandler(projectPath, os)
  )
  ipcMain.handle('list-mobile-devices', (_event, os: unknown) => listMobileDevicesHandler(os))
  ipcMain.handle('is-ruby-installed', isRubyInstalled)
  ipcMain.handle('is-rbenv-ruby-installed', isRbenvRubyInstalled)
  ipcMain.handle('is-rvm-ruby-installed', isRvmRubyInstalled)
  ipcMain.handle('is-system-ruby-installed', isSystemRubyInstalled)
  ipcMain.handle('install-rbenv-and-ruby', installRbenvAndRuby)
  ipcMain.handle('install-gems', (_event, rubyCommand: string, gems: string[]) =>
    installGems(rubyCommand, gems)
  )
  ipcMain.handle('render-step', (_event, step: Step) =>
    renderStep(step, { testIdAttribute: appState.layout?.testIdAttribute })
  )
  ipcMain.handle('get-tests', getTests)
  ipcMain.handle('list-project-tests', listProjectTestsHandler)
  ipcMain.handle('open-code-test', (_event, file: string) => openCodeTestHandler(file))
  ipcMain.handle('get-project-layout', getProjectLayoutHandler)
  ipcMain.handle('upgrade-ruby-raider', (_event, projectPath: unknown, rubyCommand: unknown) =>
    upgradeRubyRaider(projectPath, rubyCommand)
  )
  ipcMain.handle('map-failed-step', (_e, p, id, f) => mapFailedStepHandler(p, id, f))
  registerRunIpc(ipcMain)
  registerMobileSetupIpc(ipcMain)
  registerSchedulesIpc(ipcMain)
  registerTraceIpc(ipcMain)
  ipcMain.handle('accept-baseline', (event, actualPath: unknown, baselinePath: unknown) =>
    acceptBaseline(actualPath, baselinePath, makeBaselineConfirm(event.sender))
  )
  ipcMain.handle(
    'record-over-example',
    (_event, file: string, exampleName: string, steps: Step[], rubyCommand: string) =>
      recordOverExampleHandler(file, exampleName, steps, rubyCommand)
  )
  ipcMain.handle(
    'run-test',
    (_event, testId: string, projectPath: string, rubyCommand: string, test?: Test) =>
      runTestHandler(testId, projectPath, rubyCommand, test)
  )
  ipcMain.handle(
    'update-recording-settings',
    async (
      _event,
      settings: Partial<{ implicitWait: number; explicitWait: number; selectorPriority: string[]; testIdAttribute: string }>
    ) => {
      try {
        return await updateRecordingSettings(settings)
      } catch (error) {
        return { success: false, error: (error as Error).message }
      }
    }
  )

  ipcMain.handle('prepare-test-run', (_event, projectPath: unknown, testId: string, test?: Test) =>
    prepareTestRun(projectPath, testId, test)
  )
  ipcMain.handle('export-test', (_event, testData: TestData) => exportTest(testData))
  ipcMain.handle('export-project', exportProject)
  ipcMain.handle('import-project', () => importProject(appState.mainWindow!))
  ipcMain.handle('import-test', () => importTest(appState.mainWindow!))
  ipcMain.handle('set-test-tags', (_event, fileRel: unknown, tags: unknown) =>
    setTestTags(fileRel, tags)
  )
  ipcMain.handle('delete-test', (_event, args) => deleteTest(appState.mainWindow!, args))
  // The Tests list's Copy, Paste, Duplicate and Delete: project-relative spec paths only
  ipcMain.handle('read-test-file', (_event, projectPath: unknown, fileRel: unknown) =>
    readTestFile(projectPath, fileRel)
  )
  ipcMain.handle('paste-test-file', (_event, projectPath: unknown, payload: unknown) =>
    pasteTestFile(projectPath, payload)
  )
  ipcMain.handle('trash-test', (_event, projectPath: unknown, fileRel: unknown) =>
    trashTest(projectPath, fileRel)
  )
  ipcMain.handle('set-active-project', async (_event, projectPath: string | null) => {
    const wasActive = appState.projectPath
    const result = await setActiveProject(projectPath)
    // Only a project that opened is worth remembering, and the one already open is not news
    if (result.success && projectPath && projectPath !== wasActive) {
      refreshRecentProjects(() => recordRecentProject(projectPath))
    }
    return result
  })
  ipcMain.handle('list-recent-projects', () => safeRecentProjects())
  ipcMain.handle('remove-recent-project', (_event, projectPath: unknown) =>
    refreshRecentProjects(() => {
      if (typeof projectPath === 'string') removeRecentProject(projectPath)
    })
  )
  ipcMain.handle('clear-recent-projects', () => refreshRecentProjects(clearRecentProjects))
  ipcMain.handle('get-recorder-settings', () => getRecorderSettings())
  ipcMain.handle('list-saved-logins', listSavedLoginsHandler)
  ipcMain.handle('forget-saved-login', (_event, name: unknown) => forgetSavedLoginHandler(name))
  ipcMain.handle('get-selector-priority', async () => {
    const { selectorPriority, testIdAttribute } = await getRecorderSettings()
    return { selectorPriority, testIdAttribute }
  })
  ipcMain.handle('load-url-request', (_event, url: string) => loadUrlRequest(url))
  ipcMain.handle('start-recording-main', startRecordingMain)
  ipcMain.handle(
    'replay-steps-and-record',
    (event, testName: string, stepsToReplay: Step[], rubyCommand: string) =>
      replayStepsAndRecord(event, testName, stepsToReplay, rubyCommand)
  )
  ipcMain.handle('cancel-replay', () => {
    if (appState.activeReplayProcess && !appState.activeReplayProcess.killed) {
      appState.activeReplayProcess.kill('SIGKILL')
      appState.activeReplayProcess = null
    }
    cancelWebviewReplay()
    return { success: true }
  })
  ipcMain.handle('replay-in-webview', (event, steps: Step[]) =>
    replayInWebview(event, steps)
  )
  ipcMain.handle('stop-recording-main', stopRecordingMain)
  ipcMain.on('recorder-event', (_event, data: RecorderEventData) => recorderEvent(data))
  ipcMain.handle('set-pick-mode', (event, on: unknown, purpose?: unknown) =>
    handleSetPickMode(event.sender.id, on, purpose)
  )
  ipcMain.on('recorder-picked', (event, data: unknown) =>
    handleRecorderPicked(event.sender.id, data)
  )
  ipcMain.on('recorder-pick-cancelled', (event) => handleRecorderPickCancelled(event.sender.id))
  ipcMain.handle('register-recorder-webcontents', (_event, webContentsId: number) =>
    registerRecorderWebContents(webContentsId)
  )

  ipcMain.handle('save-recording', (_event, projectPath: unknown, test: Test) =>
    saveRecording(appState.mainWindow, projectPath, test)
  )
  ipcMain.handle(
    'save-trace',
    (_event, projectPath: unknown, testId: string, trace: TraceStep[], stepIds?: string[]) =>
      saveTrace(projectPath, testId, trace, stepIds)
  )
  ipcMain.handle('load-trace', (_event, testId: string) => loadTrace(testId))
  ipcMain.handle('delete-trace', async (_event, testId: string) => {
    if (appState.projectPath) await deleteTrace(appState.projectPath, testId)
  })
  ipcMain.handle('close-app', closeApp)

  // --- Scaffolding Handler ---
  ipcMain.handle('scaffold-generate', scaffoldGenerate)

  // --- Project Settings Handlers ---
  ipcMain.handle('update-timeout', (event, projectPath: string, seconds: number) =>
    updateTimeout(event, projectPath, seconds)
  )
  ipcMain.handle('update-viewport', (event, projectPath: string, width: number, height: number) =>
    updateViewport(event, projectPath, width, height)
  )
  ipcMain.handle('update-browser-options', (event, projectPath: string, options: string[]) =>
    updateBrowserOptions(event, projectPath, options)
  )
  ipcMain.handle('update-headless-mode', (event, projectPath: string, enabled: boolean) =>
    updateHeadlessMode(event, projectPath, enabled)
  )
  ipcMain.handle('open-docs', async (_event, id: unknown) => ({ success: await openDocs(id) }))
  ipcMain.handle('get-project-config', (_event, projectPath: string) =>
    getProjectConfig(projectPath)
  )

  // --- Longship Integration Handlers ---
  ipcMain.handle('get-longship-config', () => getLongshipConfig())
  ipcMain.handle('set-longship-config', (_event, config: Partial<LongshipConfig>) =>
    setLongshipConfig(config)
  )

  // --- Terminal Handlers ---
  ipcMain.handle('terminal-spawn', (_event, cwd: string, cols: number, rows: number) => {
    spawnTerminal(appState.mainWindow!, cwd, cols, rows)
  })
  ipcMain.handle('terminal-write', (_event, data: string) => {
    writeTerminal(data)
  })
  ipcMain.handle('terminal-resize', (_event, cols: number, rows: number) => {
    resizeTerminal(cols, rows)
  })
  ipcMain.handle('terminal-kill', () => {
    killTerminal()
  })

  // --- Assertion Context Menu Handler ---
  ipcMain.on('show-assertion-context-menu', (event, data: unknown) =>
    handleShowAssertionContextMenu(event.sender.id, data)
  )
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('ready', async () => {
  // Synchronous, before the first await: IPC handlers registered in whenReady() must
  // never spawn a child without a UTF-8 locale (D1).
  applyUtf8Locale()
  const fixPath = await import('fix-path')
  fixPath.default()
})
