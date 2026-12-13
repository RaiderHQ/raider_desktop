import { IpcMainInvokeEvent } from 'electron'
import { safeExec } from '../../utils/safeExec'
import { queueConfigWrite } from './projectSettings'
import { buildShellCommand } from '../../utils/shellCommand'
import { quoteShellArg } from '../../utils/shellQuote'
import { CommandType } from '@foundation/Types/commandType'

const handler = async (
  _event: IpcMainInvokeEvent,
  projectPath: string,
  width: number,
  height: number
): Promise<CommandType> => {
  const fixPath = (await import('fix-path')).default
  fixPath()

  try {
    const shellCommand = buildShellCommand(
      projectPath,
      `raider u viewport ${quoteShellArg(`${width}x${height}`)}`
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
