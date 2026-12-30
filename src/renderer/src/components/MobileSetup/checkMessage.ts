import type { TFunction } from 'i18next'
import type { MobileCheck, MobileCheckId, MobileProblems } from '@shared/types/mobile'

type ProblemKey = {
  [Id in MobileCheckId]: `${Id}.${MobileProblems[Id]}`
}[MobileCheckId]

// Every problem main can report has a text here, or this doesn't compile
const MESSAGES: Record<ProblemKey, string> = {
  'appium.noNode': 'mobileSetup.problem.noNode',
  'appium.notInstalled': 'mobileSetup.problem.appiumMissing',
  'appium.portTaken': 'mobileSetup.problem.portTaken',
  'driver.notInstalled': 'mobileSetup.problem.driverMissing',
  'xcode.macOnly': 'mobileSetup.problem.macOnly',
  'xcode.missing': 'mobileSetup.problem.xcodeMissing',
  'xcode.notFinished': 'mobileSetup.problem.xcodeNotFinished',
  'androidTools.missing': 'mobileSetup.problem.androidToolsMissing',
  'java.missing': 'mobileSetup.problem.javaMissing',
  'device.noPlatform': 'mobileSetup.problem.noPlatform',
  'device.notChosen': 'mobileSetup.problem.deviceNotChosen',
  'device.notFound': 'mobileSetup.problem.deviceNotFound',
  'device.noneFound': 'mobileSetup.problem.noDevices',
  'device.notConnected': 'mobileSetup.problem.iphoneNotConnected',
  'device.notPaired': 'mobileSetup.problem.iphoneNotPaired',
  'device.developerModeOff': 'mobileSetup.problem.developerModeOff',
  'signing.noCertificate': 'mobileSetup.problem.noCertificate',
  'signing.chooseTeam': 'mobileSetup.problem.chooseTeam',
  'app.forSimulator': 'mobileSetup.problem.appForSimulator',
  'app.unreadable': 'mobileSetup.problem.appUnreadable',
  'app.notChosen': 'mobileSetup.problem.appNotChosen',
  'app.missing': 'mobileSetup.problem.appMissing'
}

/** What is wrong, and what to do about it; null for a check that is fine */
export const problemText = (t: TFunction, check: MobileCheck): string | null =>
  check.ok
    ? null
    : t(MESSAGES[`${check.id}.${check.problem}` as ProblemKey], { name: check.detail })
