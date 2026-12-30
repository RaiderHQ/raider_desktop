import type { MobileScreen } from './mobileScreen'
import type { IphoneDetail, IphoneError } from './iphone'
import type { Step } from './step'

/** One of the two systems a mobile test runs on */
export type MobileOs = 'ios' | 'android'

/** What a mobile project was made for; 'cross_platform' holds settings for both */
export type MobilePlatform = MobileOs | 'cross_platform'

/** The part of config/capabilities.yml a device's settings live in: the whole file, or one platform */
export type DeviceBlock = 'top' | MobileOs

export interface DeviceFields {
  deviceName: string
  platformVersion: string
  app: string
}

export type DeviceEdit = Partial<DeviceFields>

export interface DeviceSettings {
  platform: MobilePlatform
  /** The platform a run uses: `platform` itself, or a cross-platform project's choice */
  /** Null when a cross-platform project's settings don't say */
  runOn: MobileOs | null
  ios?: DeviceFields
  android?: DeviceFields
  /** On an iPhone, the app's own messages are closed before anyone sees them */
  closesMessages?: true
}

export type DeviceSettingsChange =
  | { block: DeviceBlock; edit: DeviceEdit }
  | { runOn: MobileOs }
  /** Takes back `closesMessages` */
  | { keepsMessages: true }

/** A simulator or emulator on this computer */
export interface MobileDevice {
  os: MobileOs
  /** What the platform's own tools call it: a simulator's UDID, or an emulator's AVD name */
  id: string
  /** The name people know, and the one saved in the project */
  name: string
  /** OS version, such as 26.0 or 14; '' when it isn't known */
  version: string
}

/** The things a mobile run needs, each with what can be wrong with it */
export interface MobileProblems {
  /** portTaken: another program answers where the tests look for Appium */
  appium: 'noNode' | 'notInstalled' | 'portTaken'
  driver: 'notInstalled'
  /** notFinished: installed, but it still has to be opened once */
  xcode: 'macOnly' | 'missing' | 'notFinished'
  androidTools: 'missing'
  java: 'missing'
  /**
   * noPlatform: the settings don't say whether to test on iOS or Android;
   * noneFound: there is no device at all on this computer
   */
  device:
    | 'noPlatform'
    | 'notChosen'
    | 'notFound'
    | 'noneFound'
    /** The chosen iPhone */
    | 'notConnected'
    | 'notPaired'
    | 'developerModeOff'
  /** For a real iPhone, whose apps have to be signed */
  signing: 'noCertificate' | 'chooseTeam'
  /** forSimulator: a real iPhone can't open it; unreadable: not an app at all */
  app: 'notChosen' | 'missing' | 'forSimulator' | 'unreadable'
}

export type MobileCheckId = keyof MobileProblems

export type MobileCheck = {
  [Id in MobileCheckId]: {
    id: Id
    /** What the message names, such as the app file; '' when there is nothing to name */
    detail: string
  } & (
    | { ok: true }
    | {
        ok: false
        problem: MobileProblems[Id]
      }
  )
}[MobileCheckId]

export interface MobileReadiness {
  /** True when every check is ok */
  ready: boolean
  checks: MobileCheck[]
  /** The project's file names another device than the chosen one, and the tests run on that one */
  otherDevice?: true
  /** The tests run on a real iPhone, where Run anyway could cost someone their app's data */
  iphone?: true
}

/** What the app is doing to get a phone ready for a run or a recording */
export type PrepareStep =
  | 'checking'
  | 'startingAppium'
  | 'startingDevice'
  | 'waitingForDevice'
  /** For a recording: Appium opens the app on the phone */
  | 'openingApp'
  /** For a run on a real iPhone */
  | 'installingApp'
  | 'preparingIphone'

/** Why nothing could be started, when every check was fine */
export type PrepareError =
  | 'cancelled'
  | 'settingUp'
  | 'appiumFailed'
  | 'deviceFailed'
  | 'deviceTimeout'
  /** Only before a run: another Android device is connected, and Appium could take that one */
  | 'otherPhone'
  /** Only before a run: the same, but it couldn't be found out what is connected */
  | 'unknownPhones'
  /** Only before a run: the project asks for any iPhone that is connected */
  | 'anyPhone'
  /** On a real iPhone; IphoneProblem says what */
  | 'iphone'
  /** Only websites and simulators can be recorded so far */
  | 'iphoneRecording'

/** Goes with the error 'iphone' */
export interface IphoneProblem {
  reason: IphoneError
  iphone: IphoneDetail
}

/** Why a recording on a phone didn't start */
export type StartRecordingError =
  | PrepareError
  /** A run is going on */
  | 'running'
  /** The test's steps were recorded on the other system, or on a website */
  | 'otherPlatform'
  /** A project for both systems whose settings don't say which one to test on */
  | 'noPlatform'
  /** BrowserStack, or settings that name no phone */
  | 'noPhone'
  /** Appium couldn't open the app on the phone */
  | 'sessionFailed'

/** What Set up Appium would download. Fixed in main; nothing here comes back from the renderer. */
export interface AppiumSetupInfo {
  packages: Array<{ name: string; version: string }>
  source: string
  sizeMb: number
  folder: string
  /** A setup is going on right now */
  installing: boolean
}

export type AppiumSetupError =
  | 'noNode'
  | 'unsupported'
  | 'busy'
  | 'cancelled'
  | 'stalled'
  | 'offline'
  | 'diskFull'
  | 'failed'

export type AppiumSetupResult = { ok: true } | { error: AppiumSetupError }

/** Pushed on 'mobile-event' */
export type MobileEvent =
  | { type: 'prepare'; step: PrepareStep; device: string }
  | { type: 'prepared' }
  /** `packages`: how many have been downloaded so far */
  | { type: 'setup'; packages: number }
  | { type: 'setupFinished'; result: AppiumSetupResult }
  /** The phone's screen while recording; null when the recording is over */
  | { type: 'screen'; screen: MobileScreen | null }
  /** Swipes that only looked for something are one step to it: `step` takes their place */
  | { type: 'scrolledTo'; swipes: string[]; step: Step }
