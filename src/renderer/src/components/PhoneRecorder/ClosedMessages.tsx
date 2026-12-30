import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * Projects made by older versions have the iPhone close the app's own messages at once. Says so,
 * and turns it off in the project when asked to.
 */
const ClosedMessages: React.FC<{ projectPath: string; buttonClass: string }> = ({
  projectPath,
  buttonClass
}) => {
  const { t } = useTranslation()
  const [shows, setShows] = useState<'nothing' | 'closes' | 'saving' | 'kept' | 'failed'>('nothing')

  useEffect(() => {
    let left = false
    window.api.getDeviceSettings(projectPath).then(
      (settings) => {
        if (!left && 'closesMessages' in settings) setShows('closes')
      },
      (error) => console.error('Reading the device settings failed:', error)
    )
    return (): void => {
      left = true
    }
  }, [projectPath])

  const keep = async (): Promise<void> => {
    setShows('saving')
    try {
      const result = await window.api.saveDeviceSettings(projectPath, { keepsMessages: true })
      setShows('error' in result ? 'failed' : 'kept')
    } catch (error) {
      console.error('Saving the device settings failed:', error)
      setShows('failed')
    }
  }

  if (shows === 'nothing') return null
  return (
    <div role="note" className="text-xs text-neutral-dk space-y-2 border-t border-neutral-bdr pt-2">
      <p role="status">
        {t(
          shows === 'kept' || shows === 'failed'
            ? `phoneRecorder.messages.${shows}`
            : 'phoneRecorder.messages.closes'
        )}
      </p>
      {shows !== 'kept' && (
        <button
          type="button"
          className={buttonClass}
          disabled={shows === 'saving'}
          onClick={() => void keep()}
        >
          {t('phoneRecorder.messages.keep')}
        </button>
      )}
    </div>
  )
}

export default ClosedMessages
