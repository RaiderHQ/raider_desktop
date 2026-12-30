/** A real iPhone that is plugged in */
export interface ConnectedIphone {
  udid: string
  /** What its owner called it */
  name: string
  model: string
  version: string
  /** What has to be done on it first */
  problem?: 'notPaired' | 'developerModeOff'
}

/** A team whose certificate can sign what controls an iPhone */
export interface IphoneTeam {
  id: string
  name: string
}

/** The iPhone a project's tests run on. Kept on this computer, never in the project. */
export interface IphoneChoice {
  udid: string
  name: string
  /** Only when there are several to choose from */
  team?: string
  /** Before every test the app is deleted with its data and installed again */
  fresh: boolean
  /** The bundle id of the app that this was a yes for. Another app needs its own. */
  freshApp?: string
}

export interface IphoneSettings {
  phones: ConnectedIphone[]
  teams: IphoneTeam[]
  chosen: IphoneChoice | null
  /** The project's app file; null when it can't be read */
  app: { id: string; name: string } | null
  /** The project's helpers take a picture of a failure whichever app is open */
  picturesShowOtherApps: boolean
}

export type IphoneChange = { udid: string | null } | { team: string } | { fresh: boolean; app?: string }

/** Why a run on an iPhone didn't start, when every check was fine */
export type IphoneError =
  /** Another copy of the app is on the phone. Its data stays, but the user has to say yes. */
  | 'askReplace'
  /** The app and its data would be deleted before every test, and nobody said yes for this app */
  | 'askDelete'
  /** A line in the project's settings keeps Raider from protecting the app */
  | 'projectLine'
  | 'settingsUnreadable'
  | 'settingsChanged'
  /** The project's Ruby chooses an app or an iPhone itself */
  | 'projectCode'
  /** An Appium that Raider didn't start can't be told to keep the app */
  | 'otherAppium'
  /** The project names a connected iPhone, but nobody chose it in Raider */
  | 'notChosen'
  /** The project names an iPhone, and this computer isn't a Mac */
  | 'macOnly'
  | 'locked'
  | 'installFailed'
  | 'uiAutomationOff'
  | 'signingFailed'
  | 'failed'

/** What the message about it names */
export interface IphoneDetail {
  phone?: string
  app?: string
  line?: string
  /** For the two questions: what a yes is for */
  question?: string
}
