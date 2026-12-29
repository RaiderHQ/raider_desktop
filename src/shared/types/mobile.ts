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
}

export type DeviceSettingsChange = { block: DeviceBlock; edit: DeviceEdit } | { runOn: MobileOs }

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
  device: 'noPlatform' | 'notChosen' | 'notFound' | 'noneFound'
  app: 'notChosen' | 'missing'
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
}

/** What the app is doing to get a phone ready for a run or a recording */
export type PrepareStep = 'checking' | 'startingAppium' | 'startingDevice' | 'waitingForDevice'

/** Why nothing could be started, when every check was fine */
export type PrepareError =
  | 'cancelled'
  | 'settingUp'
  | 'appiumFailed'
  | 'deviceFailed'
  | 'deviceTimeout'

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
