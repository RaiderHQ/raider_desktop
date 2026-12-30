import { contextBridge, ipcRenderer, IpcRendererEvent, webUtils } from 'electron'
import type { PackagesPlace } from '@shared/types/packages'
import type { DocsLinkId } from '../shared/docsLinkIds'
import type { UpgradeResult } from '../shared/types/upgradeResult'
import type { FileNode } from '@foundation/Types/fileNode'
import type { CommandType } from '@foundation/Types/commandType'
import type { Test } from '@foundation/Types/test'
import type { TraceStep } from '@foundation/Types/traceStep'
import type { Step } from '@shared/types/step'
import type { AssertionMessage } from '@shared/types/pendingAssertion'
import type { QuickProject } from '@shared/types/quickProject'
import type { RecentProjectEntry } from '@shared/types/recentProject'
import type { ProjectCreationOptions } from '@shared/types/projectCreationTypes'
import type { RecorderSettings } from '@shared/types/recorderSettings'
import type { ProjectLayout } from '@shared/types/projectLayout'
import type { PickPurpose, PickResult } from '@shared/types/pick'
import type {
  MobileAction,
  MobileActionResult,
  PhoneRecorded,
  StartRecordingResult
} from '@shared/types/mobileScreen'
import type {
  InspectAnswer,
  InspectWhich,
  ProofAnswer,
  RawAttribute,
  TreeRow
} from '@shared/types/inspect'
import type { LegacyRunResult, PrepareTestRunResult } from '@shared/types/prepareRun'
import type { CodeTestView, ProjectTestEntry } from '@shared/types/projectTest'
import type { ProjectFileResult } from '@shared/types/projectFiles'
import type { ScaffoldParams, ScaffoldResult } from '@shared/types/scaffoldTypes'
import type { FailedStepMap, FailedStepQuery } from '@shared/types/failedStep'
import type { SavedLoginsResult } from '@shared/types/savedLogins'
import type {
  GemCliError,
  RunScheduleNowRequest,
  ScheduleChangeResult,
  ScheduleRequest,
  SchedulesList,
  SchedulesStatus
} from '@shared/types/schedules'
import type {
  DeviceSettings,
  DeviceSettingsChange,
  AppiumSetupInfo,
  AppiumSetupResult,
  MobileDevice,
  MobileEvent,
  MobileOs,
  MobileReadiness
} from '@shared/types/mobile'
import type { IphoneChange, IphoneSettings } from '@shared/types/iphone'
import type { AcceptBaselineResult } from '@shared/types/acceptBaseline'
import type {
  TraceEntryResult,
  TraceOpenResult,
  ResultTraceSource
} from '@shared/types/raiderTrace'
import type {
  ActiveRun,
  RunDefaults,
  RunEvent,
  RunRequest,
  StartRunResult
} from '@shared/types/runEvents'

declare global {
  interface Window {
    api: typeof api
  }
}

/** Wraps the listener so it gets the payload only, and returns a function removing just this one */
const subscribe = <Args extends unknown[]>(
  channel: string,
  callback: (...args: Args) => void
): (() => void) => {
  const listener = (_event: IpcRendererEvent, ...args: unknown[]): void =>
    callback(...(args as Args))
  ipcRenderer.on(channel, listener)
  return (): void => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  runRubyRaider: async (
    folderPath: string,
    projectName: string,
    automation: string,
    rubyCommand: string,
    options?: ProjectCreationOptions
  ): Promise<CommandType> => {
    return ipcRenderer.invoke(
      'run-ruby-raider',
      folderPath,
      projectName,
      automation,
      rubyCommand,
      options
    )
  },
  selectFolder: async (title: string): Promise<string | null> =>
    ipcRenderer.invoke('select-folder', title),
  readDirectory: async (folderPath: string): Promise<FileNode[]> =>
    ipcRenderer.invoke('read-directory', folderPath),
  readFile: async (
    filePath: string
  ): Promise<{
    success: boolean
    data?: string
    fileExt?: string
    error?: string
    notAllowed?: true
  }> => ipcRenderer.invoke('read-file', filePath),
  readResults: (filePath: string): Promise<{ success: boolean; data?: string; error?: string; notAllowed?: true }> =>
    ipcRenderer.invoke('read-results', filePath),
  readImage: async (
    filePath: string
  ): Promise<{ success: boolean; data?: string; fileExt?: string; error?: string }> =>
    ipcRenderer.invoke('read-image', filePath),
  editFile: async (
    filePath: string,
    newContent: string
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('edit-file', filePath, newContent),
  createProjectEntry: async (
    projectPath: string,
    parentRel: string,
    name: string,
    kind: 'file' | 'folder'
  ): Promise<ProjectFileResult> =>
    ipcRenderer.invoke('project-file-create', projectPath, parentRel, name, kind),
  copyProjectEntry: async (
    projectPath: string,
    srcRel: string,
    destParentRel: string
  ): Promise<ProjectFileResult> =>
    ipcRenderer.invoke('project-file-copy', projectPath, srcRel, destParentRel),
  duplicateProjectEntry: async (projectPath: string, rel: string): Promise<ProjectFileResult> =>
    ipcRenderer.invoke('project-file-duplicate', projectPath, rel),
  renameProjectEntry: async (
    projectPath: string,
    rel: string,
    name: string
  ): Promise<ProjectFileResult> =>
    ipcRenderer.invoke('project-file-rename', projectPath, rel, name),
  trashProjectEntry: async (projectPath: string, rel: string): Promise<ProjectFileResult> =>
    ipcRenderer.invoke('project-file-trash', projectPath, rel),
  openReport: async (projectPath: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('open-report', projectPath),
  reportExists: async (projectPath: string): Promise<boolean> =>
    ipcRenderer.invoke('report-exists', projectPath),
  createQuickProject: async (
    url: string,
    rubyCommand: string
  ): Promise<{ success: true; projectPath: string } | { success: false; error: string }> =>
    ipcRenderer.invoke('create-quick-project', url, rubyCommand),
  isQuickProject: async (projectPath: string): Promise<boolean> =>
    ipcRenderer.invoke('is-quick-project', projectPath),
  listQuickProjects: async (): Promise<QuickProject[]> => ipcRenderer.invoke('list-quick-projects'),
  /** Projects opened with Raider on this computer, newest first */
  listRecentProjects: async (): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('list-recent-projects'),
  removeRecentProject: async (projectPath: string): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('remove-recent-project', projectPath),
  clearRecentProjects: async (): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('clear-recent-projects'),
  saveQuickProjectTo: async (
    projectPath: string,
    destFolder: string
  ): Promise<{ success: true; projectPath: string } | { success: false; error: string }> =>
    ipcRenderer.invoke('save-quick-project-to', projectPath, destFolder),
  updateBrowserUrl: async (
    projectPath: string,
    url: string
  ): Promise<{ success: boolean; output?: string; error?: string }> =>
    ipcRenderer.invoke('update-browser-url', projectPath, url),
  updateBrowserType: async (
    projectPath: string,
    browser: string
  ): Promise<{ success: boolean; output?: string; error?: string }> =>
    ipcRenderer.invoke('update-browser-type', projectPath, browser),
  runCommand: async (command: string): Promise<CommandType> =>
    ipcRenderer.invoke('run-command', command),
  getPackagesPlace: async (
    rubyCommand: string,
    forProject: boolean
  ): Promise<PackagesPlace | null> =>
    ipcRenderer.invoke('get-packages-place', rubyCommand, forProject),
  installGems: async (rubyCommand: string, gems: string[]): Promise<CommandType> =>
    ipcRenderer.invoke('install-gems', rubyCommand, gems),
  isRubyInstalled: async (): Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
    missingGems?: string[]
    rubyCommand?: string
    versionWarning?: string
  }> => ipcRenderer.invoke('is-ruby-installed'),
  isRbenvRubyInstalled: async (): Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }> => ipcRenderer.invoke('is-rbenv-ruby-installed'),
  isRvmRubyInstalled: async (): Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }> => ipcRenderer.invoke('is-rvm-ruby-installed'),
  isSystemRubyInstalled: async (): Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }> => ipcRenderer.invoke('is-system-ruby-installed'),
  installRbenvAndRuby: async (): Promise<{
    success: boolean
    output?: string
    error?: string
  }> => ipcRenderer.invoke('install-rbenv-and-ruby'),

  // --- Mobile projects ---

  getDeviceSettings: async (projectPath: string): Promise<DeviceSettings | { error: string }> =>
    ipcRenderer.invoke('get-device-settings', projectPath),
  saveDeviceSettings: async (
    projectPath: string,
    change: DeviceSettingsChange
  ): Promise<{ ok: true } | { error: string }> =>
    ipcRenderer.invoke('save-device-settings', projectPath, change),
  checkMobileReady: async (projectPath: string): Promise<MobileReadiness | { error: string }> =>
    ipcRenderer.invoke('check-mobile-ready', projectPath),
  chooseAppFile: async (
    projectPath: string,
    os: MobileOs
  ): Promise<{ path: string } | { cancelled: true } | { error: string }> =>
    ipcRenderer.invoke('choose-app-file', projectPath, os),
  listMobileDevices: async (os: MobileOs): Promise<MobileDevice[]> =>
    ipcRenderer.invoke('list-mobile-devices', os),
  /** The connected iPhones, and the one this project uses on this computer */
  getIphoneSettings: async (projectPath: string): Promise<IphoneSettings | { error: string }> =>
    ipcRenderer.invoke('get-iphone-settings', projectPath),
  saveIphoneChoice: async (
    projectPath: string,
    change: IphoneChange
  ): Promise<{ ok: true } | { error: string }> =>
    ipcRenderer.invoke('save-iphone-choice', projectPath, change),
  /** The user's yes to a question about an iPhone; false when it isn't open any more */
  answerIphoneQuestion: async (id: string): Promise<boolean> =>
    ipcRenderer.invoke('answer-iphone-question', id),
  /** What setting up Appium would download; null when the project isn't an open mobile one */
  getAppiumSetup: async (projectPath: string): Promise<AppiumSetupInfo | null> =>
    ipcRenderer.invoke('get-appium-setup', projectPath),
  setUpAppium: async (projectPath: string): Promise<AppiumSetupResult> =>
    ipcRenderer.invoke('set-up-appium', projectPath),
  cancelAppiumSetup: async (): Promise<void> => ipcRenderer.invoke('cancel-appium-setup'),
  cancelMobilePrepare: async (): Promise<void> => ipcRenderer.invoke('cancel-mobile-prepare'),
  onMobileEvent: (callback: (event: MobileEvent) => void): (() => void) =>
    subscribe('mobile-event', callback),

  // --- Recorder and recorded tests APIs ---

  getTests: async (): Promise<Test[]> => ipcRenderer.invoke('get-tests'),
  listProjectTests: (): Promise<ProjectTestEntry[]> => ipcRenderer.invoke('list-project-tests'),
  openCodeTest: (file: string): Promise<CodeTestView> => ipcRenderer.invoke('open-code-test', file),
  mapFailedStep: (
    projectPath: string,
    testId: string,
    failure: FailedStepQuery
  ): Promise<FailedStepMap> => ipcRenderer.invoke('map-failed-step', projectPath, testId, failure),
  getProjectLayout: (): Promise<ProjectLayout | null> => ipcRenderer.invoke('get-project-layout'),
  upgradeRubyRaider: (projectPath: string, rubyCommand: string): Promise<UpgradeResult> =>
    ipcRenderer.invoke('upgrade-ruby-raider', projectPath, rubyCommand),
  recordOverExample: (
    file: string,
    exampleName: string,
    steps: Step[],
    rubyCommand: string
  ): Promise<
    | { success: true }
    | { success: false; error: 'notUnique'; count: number }
    | { success: false; error: string }
  > => ipcRenderer.invoke('record-over-example', file, exampleName, steps, rubyCommand),
  prepareTestRun: (
    projectPath: string,
    testId: string,
    test?: Test
  ): Promise<PrepareTestRunResult> =>
    ipcRenderer.invoke('prepare-test-run', projectPath, testId, test),
  exportProject: (): Promise<{ success: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('export-project'),
  importProject: (): Promise<{
    success: boolean
    error?: string
    imported?: number
    skipped?: number
    failed?: number
  }> => ipcRenderer.invoke('import-project'),
  setTestTags: (
    fileRel: string,
    tags: string[]
  ): Promise<{ success: boolean; fileOnly?: boolean; error?: string }> =>
    ipcRenderer.invoke('set-test-tags', fileRel, tags),
  importTest: (): Promise<{ success: boolean; test?: Test; error?: string }> =>
    ipcRenderer.invoke('import-test'),

  // Test Management
  saveRecording: async (
    projectPath: string,
    testData: Test
  ): Promise<{ success: boolean; error?: string; test?: Test }> =>
    ipcRenderer.invoke('save-recording', projectPath, testData),
  deleteTest: (
    testId: string
  ): Promise<{ success: boolean; error?: string; codeOwned?: boolean }> =>
    ipcRenderer.invoke('delete-test', { testId }),
  readTestFile: (
    projectPath: string,
    fileRel: string
  ): Promise<{ success: true; text: string } | { success: false; error: string }> =>
    ipcRenderer.invoke('read-test-file', projectPath, fileRel),
  pasteTestFile: (
    projectPath: string,
    payload: { text: string; sourceFile: string; nearFile?: string; name?: string }
  ): Promise<
    { success: true; file: string; renamed: boolean } | { success: false; error: string }
  > => ipcRenderer.invoke('paste-test-file', projectPath, payload),
  trashTest: (
    projectPath: string,
    fileRel: string
  ): Promise<
    { success: true; testId?: string; recordLeft?: true } | { success: false; error: string }
  > => ipcRenderer.invoke('trash-test', projectPath, fileRel),
  saveTrace: (
    projectPath: string,
    testId: string,
    trace: TraceStep[],
    stepIds?: string[]
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('save-trace', projectPath, testId, trace, stepIds),
  loadTrace: (testId: string): Promise<{ success: boolean; trace?: TraceStep[] }> =>
    ipcRenderer.invoke('load-trace', testId),
  deleteTrace: (testId: string): Promise<void> => ipcRenderer.invoke('delete-trace', testId),
  /** Copies a result screenshot over the project baseline after a native confirmation */
  acceptBaseline: (actualPath: string, baselinePath: string): Promise<AcceptBaselineResult> =>
    ipcRenderer.invoke('accept-baseline', actualPath, baselinePath),
  // --- Trace viewer (raider-trace zips, held in main) ---
  openTrace: (source: ResultTraceSource): Promise<TraceOpenResult> =>
    ipcRenderer.invoke('trace-open', source),
  /** Opens a file the user dropped. Its path stays in preload; a script-built File has none */
  openDroppedTrace: async (file: File): Promise<TraceOpenResult> => {
    const filePath = webUtils.getPathForFile(file)
    if (!filePath) return { ok: false, error: 'notFound' }
    return ipcRenderer.invoke('trace-open-drop', filePath)
  },
  readTraceEntry: (traceId: string, name: string): Promise<TraceEntryResult> =>
    ipcRenderer.invoke('trace-entry', traceId, name),
  closeTrace: (traceId: string): Promise<void> => ipcRenderer.invoke('trace-close', traceId),
  /** Menu bar commands (New project…, Save, Run, …); the renderer checks the value */
  onMenuCommand: (callback: (command: string) => void): (() => void) =>
    subscribe('menu-command', callback),
  /** File › Open recent: the path of a project main stored; the renderer opens it like a row */
  onOpenRecentProject: (callback: (projectPath: string) => void): (() => void) =>
    subscribe('open-recent-project', callback),
  /** Subscribes to traces opened from the menu; the returned function removes only this one */
  onTraceOpened: (callback: (result: TraceOpenResult) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, result: TraceOpenResult): void => callback(result)
    ipcRenderer.on('trace-opened', listener)
    return (): void => {
      ipcRenderer.removeListener('trace-opened', listener)
    }
  },
  // Recording Session Control
  startRecordingMain: async (testOs?: MobileOs | null): Promise<StartRecordingResult> =>
    ipcRenderer.invoke('start-recording-main', testOs),
  finishPhoneAction: (): Promise<PhoneRecorded[]> => ipcRenderer.invoke('finish-phone-action'),
  actOnPhone: (revision: number, action: MobileAction): Promise<MobileActionResult> =>
    ipcRenderer.invoke('mobile-recording-action', revision, action),
  inspectPhoneElement: (revision: number, which: InspectWhich): Promise<InspectAnswer> =>
    ipcRenderer.invoke('inspect-phone-element', revision, which),
  provePhoneOption: (revision: number, element: number, option: number): Promise<ProofAnswer> =>
    ipcRenderer.invoke('prove-phone-option', revision, element, option),
  searchPhoneElements: (revision: number, text: string): Promise<number[]> =>
    ipcRenderer.invoke('search-phone-elements', revision, text),
  getPhoneTree: (revision: number): Promise<TreeRow[]> =>
    ipcRenderer.invoke('get-phone-tree', revision),
  getPhoneAttributes: (revision: number, element: number): Promise<RawAttribute[]> =>
    ipcRenderer.invoke('get-phone-attributes', revision, element),
  replayStepsAndRecord: async (
    testName: string,
    stepsToReplay: Step[],
    rubyCommand: string
  ): Promise<{
    success: boolean
    url?: string
    preloadPath?: string
    error?: string
    cancelled?: boolean
  }> => ipcRenderer.invoke('replay-steps-and-record', testName, stepsToReplay, rubyCommand),
  cancelReplay: async (): Promise<{ success: boolean }> => ipcRenderer.invoke('cancel-replay'),
  replayInWebview: async (
    steps: Step[]
  ): Promise<{
    success: boolean
    error?: string
    failedStepId?: string
    cancelled?: boolean
    skippedStepIds?: string[]
  }> => ipcRenderer.invoke('replay-in-webview', steps),
  registerRecorderWebContents: async (webContentsId: number): Promise<void> =>
    ipcRenderer.invoke('register-recorder-webcontents', webContentsId),
  stopRecordingMain: async (): Promise<CommandType> => ipcRenderer.invoke('stop-recording-main'),
  /** Tells main whether the open document has unsaved changes, so closing asks first */
  setDocumentEdited: (edited: boolean, name: string): void =>
    ipcRenderer.send('document-edited', edited, name),
  /** Tells main whether a recording is open, so closing the window saves it first */
  setRecordingState: (active: boolean): void => ipcRenderer.send('recording-state', active),
  /** Tells main only whether a recording is running, for the Record / Stop & save menu item */
  setMenuRecording: (recording: boolean): void => ipcRenderer.send('menu-recording', recording),
  /** Main asks the page to save its recording before the window closes; returns an unsubscribe */
  onFlushRecording: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('flush-recording', listener)
    return (): void => {
      ipcRenderer.removeListener('flush-recording', listener)
    }
  },
  flushRecordingDone: (): void => ipcRenderer.send('flush-recording-done'),
  /** Turns picking one element in the recorder on or off; fails when no recorder is open */
  setPickMode: async (on: boolean, purpose?: PickPurpose): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('set-pick-mode', on, purpose),
  /** Called once when picking ends, with the element or a cancel; returns an unsubscribe */
  onRecorderPicked: (callback: (result: PickResult) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, result: PickResult): void => callback(result)
    ipcRenderer.on('recorder-picked', listener)
    return (): void => {
      ipcRenderer.removeListener('recorder-picked', listener)
    }
  },
  // --- Live test runs (RunApi) ---
  startRun: async (request: RunRequest): Promise<StartRunResult> =>
    ipcRenderer.invoke('start-run', request),
  installRunPackages: async (questionId: string): Promise<StartRunResult> =>
    ipcRenderer.invoke('install-run-packages', questionId),
  cancelRun: async (runId: string): Promise<void> => ipcRenderer.invoke('cancel-run', runId),
  getActiveRun: async (): Promise<ActiveRun | null> => ipcRenderer.invoke('get-active-run'),
  getRunDefaults: async (): Promise<RunDefaults> => ipcRenderer.invoke('get-run-defaults'),
  // --- Saved logins (active project) ---
  listSavedLogins: async (): Promise<SavedLoginsResult> => ipcRenderer.invoke('list-saved-logins'),
  forgetSavedLogin: async (name: string): Promise<{ ok: true } | { error: string }> =>
    ipcRenderer.invoke('forget-saved-login', name),
  // --- Test schedules (active project, raider schedule) ---
  schedulesStatus: async (rubyCommand: string | null): Promise<SchedulesStatus | GemCliError> =>
    ipcRenderer.invoke('schedules-status', rubyCommand),
  listSchedules: async (rubyCommand: string): Promise<SchedulesList | GemCliError> =>
    ipcRenderer.invoke('list-schedules', rubyCommand),
  addSchedule: async (
    rubyCommand: string,
    request: ScheduleRequest
  ): Promise<ScheduleChangeResult | GemCliError> =>
    ipcRenderer.invoke('add-schedule', rubyCommand, request),
  removeSchedule: async (
    rubyCommand: string,
    name: string
  ): Promise<ScheduleChangeResult | GemCliError> =>
    ipcRenderer.invoke('remove-schedule', rubyCommand, name),
  openScheduleReport: async (name: string): Promise<{ ok: true } | GemCliError> =>
    ipcRenderer.invoke('open-schedule-report', name),
  runScheduleNow: async (
    rubyCommand: string,
    request: RunScheduleNowRequest
  ): Promise<StartRunResult | GemCliError> =>
    ipcRenderer.invoke('run-schedule-now', rubyCommand, request),
  /** Something changed under the open project's .raider/schedules/ (a run, a schedule) */
  onSchedulesChanged: (callback: () => void): (() => void) =>
    subscribe('schedules-changed', callback),
  /** A failed scheduled run's banner was clicked: show the Tests tab's Schedules */
  onFocusSchedules: (callback: () => void): (() => void) => subscribe('focus-schedules', callback),
  /** A scheduled run of `projectPath` wrote raider-results: the Dashboard reloads */
  onScheduledRunFinished: (callback: (projectPath: string) => void): (() => void) =>
    subscribe('scheduled-run-finished', callback),
  /** Subscribes to live run events; the returned function removes only this subscription */
  onRunEvent: (callback: (event: RunEvent) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, runEvent: RunEvent): void => callback(runEvent)
    ipcRenderer.on('run-event', listener)
    return (): void => {
      ipcRenderer.removeListener('run-event', listener)
    }
  },
  loadUrlRequest: async (url: string): Promise<CommandType> =>
    ipcRenderer.invoke('load-url-request', url),
  renderStep: (step: Step): Promise<string> => ipcRenderer.invoke('render-step', step),
  exportTest: (
    testName: string,
    steps: Step[]
  ): Promise<{ success: boolean; path?: string; error?: string }> =>
    ipcRenderer.invoke('export-test', { testName, steps }),
  runTest: async (
    testId: string,
    projectPath: string,
    rubyCommand: string,
    test?: Test
  ): Promise<LegacyRunResult> =>
    ipcRenderer.invoke('run-test', testId, projectPath, rubyCommand, test),
  updateRecordingSettings: (
    settings: Partial<{
      implicitWait: number
      explicitWait: number
      selectorPriority: string[]
      testIdAttribute: string
    }>
  ): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('update-recording-settings', settings),
  setActiveProject: (
    projectPath: string | null
  ): Promise<{
    success: boolean
    settings?: RecorderSettings
    layout?: ProjectLayout
    error?: string
  }> => ipcRenderer.invoke('set-active-project', projectPath),
  getRecorderSettings: (): Promise<RecorderSettings> => ipcRenderer.invoke('get-recorder-settings'),
  // --- Main-to-renderer events: payload only, never the IpcRendererEvent; each returns an unsubscribe ---
  onTestsUpdated: (callback: (tests: Test[]) => void): (() => void) =>
    subscribe('tests-updated', callback),
  onRecordingStarted: (callback: (loadedUrl: string, os?: MobileOs) => void): (() => void) =>
    subscribe('recording-started', callback),
  onRecordingStopped: (callback: () => void): (() => void) =>
    subscribe('recording-stopped', callback),
  onNewRecordedStep: (callback: (step: Step) => void): (() => void) =>
    subscribe('new-recorded-step', callback),
  onAddAssertionStep: (callback: (message: AssertionMessage) => void): (() => void) =>
    subscribe('add-assertion-step', callback),
  onNewTraceStep: (callback: (traceStep: TraceStep) => void): (() => void) =>
    subscribe('new-trace-step', callback),
  onReplayFailed: (callback: (errorMsg: string) => void): (() => void) =>
    subscribe('replay-failed', callback),
  closeApp: (): Promise<void> => ipcRenderer.invoke('close-app'),

  // --- Scaffolding APIs ---
  scaffoldGenerate: async (
    params: ScaffoldParams,
    projectPath: string,
    rubyCommand: string
  ): Promise<ScaffoldResult> =>
    ipcRenderer.invoke('scaffold-generate', params, projectPath, rubyCommand),

  // --- Extended Project Settings APIs ---
  updateTimeout: async (projectPath: string, seconds: number): Promise<CommandType> =>
    ipcRenderer.invoke('update-timeout', projectPath, seconds),
  updateViewport: async (
    projectPath: string,
    width: number,
    height: number
  ): Promise<CommandType> => ipcRenderer.invoke('update-viewport', projectPath, width, height),
  updateBrowserOptions: async (projectPath: string, options: string[]): Promise<CommandType> =>
    ipcRenderer.invoke('update-browser-options', projectPath, options),
  updateHeadlessMode: async (
    projectPath: string,
    enabled: boolean
  ): Promise<{ success: boolean; output?: string; error?: string }> =>
    ipcRenderer.invoke('update-headless-mode', projectPath, enabled),
  openDocs: (id: DocsLinkId): Promise<{ success: boolean }> => ipcRenderer.invoke('open-docs', id),
  getProjectConfig: async (
    projectPath: string
  ): Promise<{
    success: boolean
    config?: {
      baseUrl?: string
      browser?: string
      headless?: boolean
      timeout?: number
      browserArguments?: string[]
    }
    error?: string
  }> => ipcRenderer.invoke('get-project-config', projectPath),

  // --- Longship Integration APIs ---
  getLongshipConfig: async (): Promise<{
    url: string
    apiKey: string
    enabled: boolean
  }> => ipcRenderer.invoke('get-longship-config'),
  setLongshipConfig: async (config: {
    url?: string
    apiKey?: string
    enabled?: boolean
  }): Promise<{ url: string; apiKey: string; enabled: boolean }> =>
    ipcRenderer.invoke('set-longship-config', config),

  // --- Terminal APIs ---
  terminalSpawn: async (cwd: string, cols: number, rows: number): Promise<void> =>
    ipcRenderer.invoke('terminal-spawn', cwd, cols, rows),
  terminalWrite: async (data: string): Promise<void> => ipcRenderer.invoke('terminal-write', data),
  terminalResize: async (cols: number, rows: number): Promise<void> =>
    ipcRenderer.invoke('terminal-resize', cols, rows),
  terminalKill: async (): Promise<void> => ipcRenderer.invoke('terminal-kill'),
  onTerminalData: (callback: (data: string) => void): (() => void) =>
    subscribe('terminal-data', callback),
  onTerminalExit: (callback: () => void): (() => void) => subscribe('terminal-exit', callback)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    // Deliberately empty
  }
} else {
  // @ts-ignore (define in dts)
  window.api = api
  // The e2e build runs without isolation (same gate as main's contextIsolation) and one spec
  // calls a raw channel to prove main refuses it. Production builds drop this block.
  if (import.meta.env.MODE === 'e2e' && process.env.NODE_ENV === 'test') {
    ;(window as unknown as { __e2eInvoke: unknown }).__e2eInvoke = (
      channel: string,
      ...args: unknown[]
    ): Promise<unknown> => ipcRenderer.invoke(channel, ...args)
  }
}
