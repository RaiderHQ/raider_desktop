import { IpcMainInvokeEvent } from 'electron'
import { safeExec } from '../../utils/safeExec'
import { queueConfigWrite } from './projectSettings'
import { buildShellCommand } from '../../utils/shellCommand'
import { quoteShellArg } from '../../utils/shellQuote'
import { CommandType } from '@foundation/Types/commandType'
import { refreshRecorderSettings } from '../project/setActiveProject'

const handler = async (
  _event: IpcMainInvokeEvent,
  projectPath: string,
  browser: string
): Promise<CommandType> => {
  const fixPath = (await import('fix-path')).default
  fixPath()

  try {
    const shellCommand = buildShellCommand(
      projectPath,
      `raider u browser ${quoteShellArg(browser.toLowerCase())}`
    )

    // The gem rewrites config.yml: queued with every other write to it
    const result = await queueConfigWrite(projectPath, () =>
      safeExec(shellCommand, { timeout: 30_000 })
    )

    if (result.exitCode !== 0) {
      return {
        success: false,
        output: result.stderr.trim() || result.stdout.trim(),
        error: result.stderr.trim()
      }
    }
    await refreshRecorderSettings(projectPath)
    return { success: true, output: result.stdout.trim() }
  } catch (error) {
    return {
      success: false,
      output: '',
      error: (error as Error).message
    }
  }
}

export default handler
