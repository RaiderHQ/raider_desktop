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
  runOn: MobileOs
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

/** The things a mobile run needs, in the order they are shown */
export type MobileCheckId = 'appium' | 'app'

export interface MobileCheck {
  id: MobileCheckId
  ok: boolean
  /** What the message names, such as the app file; '' when there is nothing to name */
  detail: string
}

export interface MobileReadiness {
  /** True when every check is ok */
  ready: boolean
  checks: MobileCheck[]
}
