import { dialog } from 'electron'
import { realpath, stat } from 'fs/promises'
import { extname, isAbsolute, relative, sep } from 'path'
import type { MobileOs } from '@shared/types/mobile'
import { lastDialogDirectory, rememberDialogPick } from '../../utils/dialogDirectory'
import { safeError } from '../../utils/safeLog'
import { activeProject } from '../project/activeProject'

const NOT_OPEN = 'This project is not open.'
const NOT_CHOSEN = "Couldn't choose the app file."
// The renderer maps this one to its own copy
const NOT_AN_APP = 'not-an-app'

type Property = 'openFile' | 'openDirectory'

// An iOS simulator build is a .app folder, so iOS also opens folders. Leaving out
// 'treatPackageAsDirectory' makes macOS pick a .app bundle whole rather than browse into it.
const PICKERS: Record<MobileOs, { properties: Property[]; name: string; extensions: string[] }> = {
  ios: { properties: ['openFile', 'openDirectory'], name: 'iOS app', extensions: ['app', 'ipa'] },
  android: { properties: ['openFile'], name: 'Android app', extensions: ['apk', 'aab'] }
}

/** The pick relative to the project (posix separators) when it's inside it, else as picked */
async function projectRelative(project: string, picked: string): Promise<string> {
  try {
    const inside = relative(await realpath(project), await realpath(picked))
    const outside = inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    if (inside && !outside) return inside.split(sep).join('/')
  } catch {
    // An unresolvable path can't be shown to be inside the project
  }
  return picked
}

/** The iOS picker lets any folder through, and only a folder can be a .app */
async function isApp(picked: string, os: MobileOs): Promise<boolean> {
  const extension = extname(picked).slice(1).toLowerCase()
  if (!PICKERS[os].extensions.includes(extension)) return false
  return (await stat(picked)).isDirectory() === (extension === 'app')
}

/** 'choose-app-file': a file picker for the app a mobile project tests */
export async function chooseAppFileHandler(
  projectPath: unknown,
  os: unknown
): Promise<{ path: string } | { cancelled: true } | { error: string }> {
  const project = await activeProject(projectPath)
  if (!project) return { error: NOT_OPEN }
  if (os !== 'ios' && os !== 'android') return { error: NOT_CHOSEN }
  try {
    const { properties, name, extensions } = PICKERS[os]
    const result = await dialog.showOpenDialog({
      defaultPath: lastDialogDirectory() ?? project,
      properties,
      filters: [{ name, extensions }]
    })
    if (result.canceled || result.filePaths.length === 0) return { cancelled: true }
    rememberDialogPick(result.filePaths)
    const [picked] = result.filePaths
    if (!(await isApp(picked, os))) return { error: NOT_AN_APP }
    return { path: await projectRelative(project, picked) }
  } catch (error) {
    safeError('choose-app-file failed:', error)
    return { error: NOT_CHOSEN }
  }
}
