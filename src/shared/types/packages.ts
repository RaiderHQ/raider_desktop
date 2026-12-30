/** Where a project's packages (gems) are installed, as the Ruby the app uses says itself */
export interface PackagesPlace {
  rubyVersion: string
  folder: string
  /** True for the Ruby's own folder, which every project on this computer uses */
  shared: boolean
}

/** What a run asks before anything is installed */
export interface PackagesQuestion {
  /** Goes back to main with the yes; main installs nothing without it */
  id: string
  /** The packages, the ones the project names itself first; empty when they aren't known */
  names: string[]
  /** False when `names` is what the project asks for, and some of it may be there already */
  exact: boolean
  /** Null when Ruby couldn't say */
  place: PackagesPlace | null
}
