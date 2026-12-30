import type { DocsLinkId } from '@shared/docsLinkIds'
import type { FileNode } from '@shared/types/fileNode'
import type { CommandType } from '@shared/types/commandType'
import type { Test } from '@shared/types/test'
import type { TraceStep } from '@shared/types/traceStep'
import type { Step } from '@shared/types/step'
import type { ProjectCreationOptions } from '@shared/types/projectCreationTypes'
import type { RecorderSettings } from '@shared/types/recorderSettings'
import type { ProjectLayout } from '@shared/types/projectLayout'
import type { UpgradeResult } from '@shared/types/upgradeResult'
import type { RecentProjectEntry } from '@shared/types/recentProject'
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
import type { QuickProject } from '@shared/types/quickProject'
import type { RunApi, StartRunResult } from '@shared/types/runEvents'
import type { AssertionMessage } from '@shared/types/pendingAssertion'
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
import type { PackagesPlace } from '@shared/types/packages'

/** Live-run methods (startRun, installRunPackages, cancelRun, getActiveRun, getRunDefaults, onRunEvent) come from RunApi. */
export interface WindowApi extends RunApi {
  // --- Project Management ---
  runRubyRaider: (
    folderPath: string,
    projectName: string,
    automation: string,
    rubyCommand: string,
    options?: ProjectCreationOptions
  ) => Promise<CommandType>
  createQuickProject: (
    url: string,
    rubyCommand: string
  ) => Promise<{ success: true; projectPath: string } | { success: false; error: string }>
  isQuickProject: (projectPath: string) => Promise<boolean>
  /** Quick record projects in Raider's own folder, newest first */
  listQuickProjects: () => Promise<QuickProject[]>
  /** Projects opened with Raider on this computer, newest first (U8) */
  listRecentProjects: () => Promise<RecentProjectEntry[]>
  removeRecentProject: (projectPath: string) => Promise<RecentProjectEntry[]>
  clearRecentProjects: () => Promise<RecentProjectEntry[]>
  saveQuickProjectTo: (
    projectPath: string,
    destFolder: string
  ) => Promise<{ success: true; projectPath: string } | { success: false; error: string }>
  selectFolder: (title: string) => Promise<string | null>
  readDirectory: (folderPath: string) => Promise<FileNode[]>
  readFile: (
    filePath: string
  ) => Promise<{ success: boolean; data?: string; fileExt?: string; error?: string }>
  /** A results file of a run, without the passwords in its failures */
  readResults: WindowApi['readFile']
  readImage: (
    filePath: string
  ) => Promise<{ success: boolean; data?: string; fileExt?: string; error?: string }>
  editFile: (filePath: string, newContent: string) => Promise<{ success: boolean; error?: string }>
  /**
   * Files tab context menu: `projectPath` is the project the renderer works on (refused when
   * another one is open); paths are project-relative POSIX, '' is the project root
   */
  createProjectEntry: (
    projectPath: string,
    parentRel: string,
    name: string,
    kind: 'file' | 'folder'
  ) => Promise<ProjectFileResult>
  copyProjectEntry: (
    projectPath: string,
    srcRel: string,
    destParentRel: string
  ) => Promise<ProjectFileResult>
  duplicateProjectEntry: (projectPath: string, rel: string) => Promise<ProjectFileResult>
  renameProjectEntry: (projectPath: string, rel: string, name: string) => Promise<ProjectFileResult>
  trashProjectEntry: (projectPath: string, rel: string) => Promise<ProjectFileResult>
  openReport: (projectPath: string) => Promise<{ success: boolean; error?: string }>
  reportExists: (projectPath: string) => Promise<boolean>

  // --- Ruby & Dependencies ---
  isRubyInstalled: () => Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
    missingGems?: string[]
    rubyCommand?: string
    versionWarning?: string
  }>
  isRbenvRubyInstalled: () => Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }>
  isRvmRubyInstalled: () => Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }>
  isSystemRubyInstalled: () => Promise<{
    success: boolean
    rubyVersion?: string
    error?: string
  }>
  installRbenvAndRuby: () => Promise<{
    success: boolean
    output?: string
    error?: string
  }>
  /**
   * Where packages go: the open project's, or without `forProject` the ones Raider itself
   * needs (`rubyCommand` can then be the prefix the Ruby check answers). Null when unknown.
   */
  getPackagesPlace: (rubyCommand: string, forProject: boolean) => Promise<PackagesPlace | null>
  installGems: (rubyCommand: string, gems: string[]) => Promise<CommandType>

  // --- Browser Configuration ---
  updateBrowserUrl: (
    projectPath: string,
    url: string
  ) => Promise<{ success: boolean; output?: string; error?: string }>
  updateBrowserType: (
    projectPath: string,
    browser: string
  ) => Promise<{ success: boolean; output?: string; error?: string }>

  // --- Mobile projects ---
  getDeviceSettings: (projectPath: string) => Promise<DeviceSettings | { error: string }>
  saveDeviceSettings: (
    projectPath: string,
    change: DeviceSettingsChange
  ) => Promise<{ ok: true } | { error: string }>
  checkMobileReady: (projectPath: string) => Promise<MobileReadiness | { error: string }>
  chooseAppFile: (
    projectPath: string,
    os: MobileOs
  ) => Promise<{ path: string } | { cancelled: true } | { error: string }>
  /** The simulators or emulators on this computer; none when their tools aren't installed */
  listMobileDevices: (os: MobileOs) => Promise<MobileDevice[]>
  /** The connected iPhones, and the one this project uses on this computer */
  getIphoneSettings: (projectPath: string) => Promise<IphoneSettings | { error: string }>
  saveIphoneChoice: (
    projectPath: string,
    change: IphoneChange
  ) => Promise<{ ok: true } | { error: string }>
  /** The user's yes to a question about an iPhone; false when it isn't open any more */
  answerIphoneQuestion: (id: string) => Promise<boolean>
  /** What setting up Appium would download; null when the project isn't an open mobile one */
  getAppiumSetup: (projectPath: string) => Promise<AppiumSetupInfo | null>
  setUpAppium: (projectPath: string) => Promise<AppiumSetupResult>
  cancelAppiumSetup: () => Promise<void>
  cancelMobilePrepare: () => Promise<void>
  onMobileEvent: (callback: (event: MobileEvent) => void) => () => void

  // --- Test Execution ---
  runCommand: (command: string) => Promise<CommandType>
  /** `test`, when given, is saved before it runs, so the run never lags behind the editor */
  runTest: (
    testId: string,
    projectPath: string,
    rubyCommand: string,
    test?: Test
  ) => Promise<LegacyRunResult>
  /** Saves `test` when needed and returns the spec file to run live; runs nothing */
  prepareTestRun: (
    projectPath: string,
    testId: string,
    test?: Test
  ) => Promise<PrepareTestRunResult>

  // --- Step Rendering ---
  /** Ruby for one step, in the active project's automation (Selenium or Watir). */
  renderStep: (step: Step) => Promise<string>

  /** The active project's recorded tests, with their steps; [] without a project */
  getTests: () => Promise<Test[]>
  /** Every spec file of the active project (recorded or hand-written); [] without a project */
  listProjectTests: () => Promise<ProjectTestEntry[]>
  /** Read-only view of a listed spec file; rejects for any other path */
  openCodeTest: (file: string) => Promise<CodeTestView>
  /** The recorded step a failed row's frames point into, or why there is none; never rejects */
  mapFailedStep: (
    projectPath: string,
    testId: string,
    failure: FailedStepQuery
  ) => Promise<FailedStepMap>
  getProjectLayout: () => Promise<ProjectLayout | null>
  upgradeRubyRaider: (projectPath: string, rubyCommand: string) => Promise<UpgradeResult>
  /** Replaces the one example named `exampleName` in a listed spec file with `steps` */
  recordOverExample: (
    file: string,
    exampleName: string,
    steps: Step[],
    rubyCommand: string
  ) => Promise<
    | { success: true }
    | { success: false; error: 'notUnique'; count: number }
    | { success: false; error: string }
  >
  exportProject: () => Promise<{ success: boolean; path?: string; error?: string }>
  importProject: () => Promise<{
    success: boolean
    error?: string
    imported?: number
    skipped?: number
    failed?: number
  }>
  setTestTags: (
    fileRel: string,
    tags: string[]
  ) => Promise<{ success: boolean; fileOnly?: boolean; error?: string }>
  importTest: () => Promise<{ success: boolean; test?: Test; error?: string }>

  // --- Saved logins (active project) ---
  /** The project's saved logins, without cookies or storage */
  listSavedLogins: () => Promise<SavedLoginsResult>
  forgetSavedLogin: (name: string) => Promise<{ ok: true } | { error: string }>

  // --- Test schedules (active project, raider schedule, ruby_raider 4.2+) ---
  /** Read from files only: whether the project's gem can schedule, and the platform */
  schedulesStatus: (rubyCommand: string | null) => Promise<SchedulesStatus | GemCliError>
  /** The project's schedules, each with its last run (the run log's, busy included) */
  listSchedules: (rubyCommand: string) => Promise<SchedulesList | GemCliError>
  /** Adds the schedule, or replaces the one with its name */
  addSchedule: (
    rubyCommand: string,
    request: ScheduleRequest
  ) => Promise<ScheduleChangeResult | GemCliError>
  removeSchedule: (rubyCommand: string, name: string) => Promise<ScheduleChangeResult | GemCliError>
  /** The schedule's own last report, else raider-results/index.html; else `noReport` */
  openScheduleReport: (name: string) => Promise<{ ok: true } | GemCliError>
  /** Runs the schedule's tests now as a normal app run; main reads the schedule itself */
  runScheduleNow: (
    rubyCommand: string,
    request: RunScheduleNowRequest
  ) => Promise<StartRunResult | GemCliError>
  /** Something changed under the open project's .raider/schedules/; returns an unsubscribe */
  onSchedulesChanged: (callback: () => void) => () => void
  /** A failed scheduled run's banner was clicked: show the Schedules; returns an unsubscribe */
  onFocusSchedules: (callback: () => void) => () => void
  /** A scheduled run of `projectPath` wrote raider-results; returns an unsubscribe */
  onScheduledRunFinished: (callback: (projectPath: string) => void) => () => void

  // --- Test Management ---
  /** `test` is the test as saved, with its project file when it has one */
  saveRecording: (
    projectPath: string,
    testData: Test
  ) => Promise<{ success: boolean; error?: string; test?: Test }>
  deleteTest: (testId: string) => Promise<{ success: boolean; error?: string; codeOwned?: boolean }>
  /** The text of a spec file of the open project (`fileRel` is project-relative), for Copy */
  readTestFile: (
    projectPath: string,
    fileRel: string
  ) => Promise<{ success: true; text: string } | { success: false; error: string }>
  /** Writes `text` as a new `<base>_copy[_n]_spec.rb` (its first plain describe renamed to `name`); returns its project-relative path */
  pasteTestFile: (
    projectPath: string,
    payload: { text: string; sourceFile: string; nearFile?: string; name?: string }
  ) => Promise<
    { success: true; file: string; renamed: boolean } | { success: false; error: string }
  >
  /** Moves a spec file (and its record, if recorded) to the OS Trash; a recorded test's trace is deleted */
  trashTest: (
    projectPath: string,
    fileRel: string
  ) => Promise<
    { success: true; testId?: string; recordLeft?: true } | { success: false; error: string }
  >
  exportTest: (
    testName: string,
    steps: Step[]
  ) => Promise<{ success: boolean; path?: string; error?: string }>

  // --- Recording Session ---
  /**
   * Opens what the project tests: a website, or an app on a phone. `testOs`: the system the
   * steps that stay were recorded on (null: a website); left out when none stay
   */
  startRecordingMain: (testOs?: MobileOs | null) => Promise<StartRecordingResult>
  /** Does on the phone what the user did on its picture; `revision` is the picture's */
  /** What the action the phone is doing records; answers once it is recorded */
  finishPhoneAction: () => Promise<PhoneRecorded[]>
  actOnPhone: (revision: number, action: MobileAction) => Promise<MobileActionResult>
  /** For Inspect. All of these are about the screen with this `revision`, and press nothing */
  inspectPhoneElement: (revision: number, which: InspectWhich) => Promise<InspectAnswer>
  /** What one of the options finds on the phone itself */
  provePhoneOption: (revision: number, element: number, option: number) => Promise<ProofAnswer>
  /** The numbers of the elements that say this */
  searchPhoneElements: (revision: number, text: string) => Promise<number[]>
  getPhoneTree: (revision: number) => Promise<TreeRow[]>
  getPhoneAttributes: (revision: number, element: number) => Promise<RawAttribute[]>
  replayStepsAndRecord: (
    testName: string,
    stepsToReplay: Step[],
    rubyCommand: string
  ) => Promise<{
    success: boolean
    url?: string
    preloadPath?: string
    error?: string
    cancelled?: boolean
  }>
  cancelReplay: () => Promise<{ success: boolean }>
  replayInWebview: (steps: Step[]) => Promise<{
    success: boolean
    error?: string
    failedStepId?: string
    cancelled?: boolean
    skippedStepIds?: string[]
  }>
  registerRecorderWebContents: (webContentsId: number) => Promise<void>
  stopRecordingMain: () => Promise<CommandType>
  /** Tells main whether the open document has unsaved changes, so closing asks first */
  setDocumentEdited: (edited: boolean, name: string) => void
  /** Tells main whether a recording is open, so closing the window saves it first */
  setRecordingState: (active: boolean) => void
  /** Tells main only whether a recording is running, for the Record / Stop & save menu item */
  setMenuRecording: (recording: boolean) => void
  /** Main asks the page to save its recording before the window closes; returns an unsubscribe */
  onFlushRecording: (callback: () => void) => () => void
  flushRecordingDone: () => void
  /** Turns picking one element in the recorder on or off; fails when no recorder is open */
  setPickMode: (on: boolean, purpose?: PickPurpose) => Promise<{ success: boolean }>
  /** Called once when picking ends, with the element or a cancel; returns an unsubscribe */
  onRecorderPicked: (callback: (result: PickResult) => void) => () => void
  loadUrlRequest: (url: string) => Promise<CommandType>
  updateRecordingSettings: (
    settings: Partial<{
      implicitWait: number
      explicitWait: number
      selectorPriority: string[]
      testIdAttribute: string
    }>
  ) => Promise<{ success: boolean; error?: string }>
  setActiveProject: (projectPath: string | null) => Promise<{
    success: boolean
    settings?: RecorderSettings
    layout?: ProjectLayout
    error?: string
  }>
  getRecorderSettings: () => Promise<RecorderSettings>

  // --- Trace Management ---
  /** Refused unless `projectPath` is the project open in main */
  saveTrace: (
    projectPath: string,
    testId: string,
    trace: TraceStep[],
    stepIds?: string[]
  ) => Promise<{ success: boolean; error?: string }>
  loadTrace: (testId: string) => Promise<{ success: boolean; trace?: TraceStep[] }>
  deleteTrace: (testId: string) => Promise<void>

  /** Copies a result screenshot over the project baseline after a native confirmation */
  acceptBaseline: (actualPath: string, baselinePath: string) => Promise<AcceptBaselineResult>
  // --- Trace viewer (raider-trace zips, held in main) ---
  /** A trace listed in run.json; it must sit in the active project's raider-results */
  openTrace: (source: ResultTraceSource) => Promise<TraceOpenResult>
  /** A trace file the user dropped on the window */
  openDroppedTrace: (file: File) => Promise<TraceOpenResult>
  /** One screenshot or snapshot, fetched lazily by the name the index gives */
  readTraceEntry: (traceId: string, name: string) => Promise<TraceEntryResult>
  closeTrace: (traceId: string) => Promise<void>
  /** Menu bar commands as plain strings; returns an unsubscribe function */
  onMenuCommand: (callback: (command: string) => void) => () => void
  onOpenRecentProject: (callback: (projectPath: string) => void) => () => void
  /** Traces opened from File → Open trace; returns an unsubscribe function */
  onTraceOpened: (callback: (result: TraceOpenResult) => void) => () => void

  // --- Main-to-renderer events (each returns an unsubscribe function) ---
  /** The recorded tests changed; carries them as main now has them */
  onTestsUpdated: (callback: (tests: Test[]) => void) => () => void
  /** With the website's address, or '' and the phone's system */
  onRecordingStarted: (callback: (loadedUrl: string, os?: MobileOs) => void) => () => void
  onRecordingStopped: (callback: () => void) => () => void
  onNewRecordedStep: (callback: (step: Step) => void) => () => void
  onAddAssertionStep: (callback: (message: AssertionMessage) => void) => () => void
  onNewTraceStep: (callback: (traceStep: TraceStep) => void) => () => void
  onReplayFailed: (callback: (errorMsg: string) => void) => () => void

  // --- Scaffolding ---
  scaffoldGenerate: (
    params: ScaffoldParams,
    projectPath: string,
    rubyCommand: string
  ) => Promise<ScaffoldResult>

  // --- Extended Project Settings ---
  updateTimeout: (projectPath: string, seconds: number) => Promise<CommandType>
  updateViewport: (projectPath: string, width: number, height: number) => Promise<CommandType>
  updateBrowserOptions: (projectPath: string, options: string[]) => Promise<CommandType>
  updateHeadlessMode: (
    projectPath: string,
    enabled: boolean
  ) => Promise<{ success: boolean; output?: string; error?: string }>
  openDocs: (id: DocsLinkId) => Promise<{ success: boolean }>
  getProjectConfig: (projectPath: string) => Promise<{
    success: boolean
    config?: {
      baseUrl?: string
      browser?: string
      headless?: boolean
      timeout?: number
      browserArguments?: string[]
    }
    error?: string
  }>

  // --- Longship Integration ---
  getLongshipConfig: () => Promise<{
    url: string
    apiKey: string
    enabled: boolean
  }>
  setLongshipConfig: (config: {
    url?: string
    apiKey?: string
    enabled?: boolean
  }) => Promise<{ url: string; apiKey: string; enabled: boolean }>

  // --- Terminal ---
  terminalSpawn: (cwd: string, cols: number, rows: number) => Promise<void>
  terminalWrite: (data: string) => Promise<void>
  terminalResize: (cols: number, rows: number) => Promise<void>
  terminalKill: () => Promise<void>
  onTerminalData: (callback: (data: string) => void) => () => void
  onTerminalExit: (callback: () => void) => () => void

  // --- App Lifecycle ---
  closeApp: () => Promise<void>
}
