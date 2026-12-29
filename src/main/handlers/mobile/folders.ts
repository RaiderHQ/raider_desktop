import { join } from 'path'

// What mobile testing keeps in the app's own data folder

/** The Appium that Set up Appium installed, with its drivers */
export const appiumFolder = (userData: string): string => join(userData, 'appium')
/** A setup that isn't finished; it takes the place of the one above only when it is */
export const stagingFolder = (userData: string): string => join(userData, 'appium-setup')
/** Says that a setup is going on, for another running copy of the app */
export const setupLock = (userData: string): string => join(userData, 'appium-setup.lock')
/** npm's downloads during a setup, so that a new try after a failure goes on from there */
export const downloadFolder = (userData: string): string => join(userData, 'appium-download')
/** Where the app's Appium runs */
export const serverFolder = (userData: string): string => join(userData, 'appium-server')
