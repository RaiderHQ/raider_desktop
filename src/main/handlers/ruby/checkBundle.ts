import path from 'path'
import { safeExec } from '../../utils/safeExec'
import { CommandType } from '@foundation/Types/commandType'
import { LOCAL_CHECK, PACKAGES_MISSING_EXIT } from './localCheck'

/** `missing`: packages aren't installed; without it a failure is the check's own */
export type BundleCheck = CommandType & { missing?: boolean }

const handler = async (projectPath: string, rubyCommand: string): Promise<BundleCheck> => {
  const fixPath = (await import('fix-path')).default
  fixPath()

  try {
    if (typeof projectPath !== 'string' || projectPath.trim() === '') {
      throw new Error('Invalid projectPath: Must be a non-empty string')
    }
    if (typeof rubyCommand !== 'string' || rubyCommand.trim() === '') {
      throw new Error('Invalid rubyCommand: A command to set the Ruby environment is required.')
    }

    const normalizedPath = path.resolve(projectPath)
    const command = `${rubyCommand} -e "${LOCAL_CHECK}"`

    const result = await safeExec(command, { cwd: normalizedPath, timeout: 120_000 })

    if (result.exitCode === null) {
      return {
        success: false,
        output: '',
        error: 'it took longer than 2 minutes. Run the tests again.'
      }
    }
    if (result.exitCode !== 0) {
      return {
        success: false,
        error: result.stderr.trim(),
        output: result.stdout.trim(),
        missing: result.exitCode === PACKAGES_MISSING_EXIT
      }
    }
    return { success: true, output: result.stdout.trim() }
  } catch (e) {
    return {
      success: false,
      output: '',
      error: e instanceof Error ? e.message : String(e)
    }
  }
}

export default handler
