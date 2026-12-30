import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import { buttonClass } from './buttonClass'

export interface MessagesNote {
  shows: 'nothing' | 'closes' | 'saving' | 'kept' | 'failed'
  keep: () => void
  dismiss: () => void
}

/**
 * Projects made by older versions have the iPhone close the app's own messages at once. This says
 * so for the project, and turns it off there when asked to. Null when there is none to look at.
 */
export function useMessagesNote(projectPath: string | null): MessagesNote {
  const [shows, setShows] = useState<MessagesNote['shows']>('nothing')

  useEffect(() => {
    setShows('nothing')
    if (projectPath === null) return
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
    if (projectPath === null) return
    // Put away meanwhile, it stays away
    const answer = (now: 'kept' | 'failed'): void =>
      setShows((before) => (before === 'saving' ? now : before))
    setShows('saving')
    try {
      const result = await window.api.saveDeviceSettings(projectPath, { keepsMessages: true })
      answer('error' in result ? 'failed' : 'kept')
    } catch (error) {
      console.error('Saving the device settings failed:', error)
      answer('failed')
    }
  }

  return {
    shows,
    keep: () => void keep(),
    dismiss: useCallback(() => setShows('nothing'), [])
  }
}

interface ClosedMessagesProps {
  note: MessagesNote
  /** Where it takes room from the picture it can be put away */
  onDismiss?: () => void
}

const ClosedMessages: React.FC<ClosedMessagesProps> = ({ note: { shows, keep }, onDismiss }) => {
  const { t } = useTranslation()
  if (shows === 'nothing') return null
  const text = (
    <p role="status" className="min-w-0 flex-1 basis-64">
      {t(
        shows === 'kept' || shows === 'failed'
          ? `phoneRecorder.messages.${shows}`
          : 'phoneRecorder.messages.closes'
      )}
    </p>
  )
  const button = shows !== 'kept' && (
    <button
      type="button"
      className={`shrink-0 ${buttonClass}`}
      disabled={shows === 'saving'}
      onClick={keep}
    >
      {t('phoneRecorder.messages.keep')}
    </button>
  )
  return onDismiss ? (
    <div
      role="note"
      className="shrink-0 flex items-start gap-2 text-xs text-neutral-dk border border-neutral-bdr rounded px-2 py-1.5"
    >
      {/* Without room for both beside each other, the button goes below the text */}
      <div className="flex-1 min-w-0 flex flex-wrap items-start gap-2">
        {text}
        {button}
      </div>
      <button
        type="button"
        aria-label={t('phoneRecorder.messages.dismiss')}
        className="shrink-0 p-1 text-neutral-md hover:text-neutral-dark"
        onClick={onDismiss}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  ) : (
    <div role="note" className="text-xs text-neutral-dk space-y-2 border-t border-neutral-bdr pt-2">
      {text}
      {button}
    </div>
  )
}

export default ClosedMessages
