import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import Button from '@components/Button'
import InputField from '@components/InputField'
import Tooltip from '@components/Tooltip'
import RubyInstallModal from '@components/RubyInstallModal'
import RubyGemsInstallModal from '@components/RubyGemsInstallModal'
import { showErrorToast } from '@foundation/errorToast'
import { installMissingGems } from '@foundation/installGems'
import useProjectStore from '@foundation/Stores/projectStore'
import useVersionStore, { supportsRuntime } from '@foundation/Stores/versionStore'
import useRecorderStore from '@foundation/Stores/recorderStore'
import useRubyStore from '@foundation/Stores/rubyStore'
import { withScheme } from '@shared/recordUrl'

interface QuickRecordDialogProps {
  onClose: () => void
}

/** `prefix`: what goes before a gem command, as the check answers it while gems are missing */
interface MissingGems {
  gems: string[]
  prefix: string
}

/** Asks for a website and a test name, then opens a throwaway project ready to record. */
const QuickRecordDialog: React.FC<QuickRecordDialogProps> = ({ onClose }) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { rubyCommand } = useRubyStore()
  const setProjectPath = useProjectStore((s) => s.setProjectPath)
  // raider new on an older gem writes a 3.x project the desktop can neither record into nor run
  const gemSupported = useVersionStore((s) => supportsRuntime(s.version))
  // The message says to install the gem and come back, so the version is read again on open
  useEffect(() => {
    void useVersionStore.getState().loadVersion()
  }, [])
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  // Gems Raider needs that are missing: the setup help replaces the form until closed
  const [missing, setMissing] = useState<MissingGems | null>(null)

  // Without Ruby there is nothing to create the project with
  if (!rubyCommand) {
    return <RubyInstallModal onClose={onClose} onCloseApp={() => window.api.closeApp()} />
  }

  if (missing) {
    return (
      <RubyGemsInstallModal
        missingGems={missing.gems}
        gemPrefix={missing.prefix}
        onInstall={() => {
          setMissing(null)
          void installMissingGems(missing.prefix, missing.gems)
        }}
        onClose={() => setMissing(null)}
      />
    )
  }

  /** The gems Raider needs that this Ruby lacks (null when the check itself fails) */
  const findMissingGems = async (): Promise<MissingGems | null> => {
    try {
      const check = await window.api.isRubyInstalled()
      if (check.success || !check.rubyCommand || !check.missingGems?.length) return null
      return { gems: check.missingGems, prefix: check.rubyCommand }
    } catch {
      return null
    }
  }

  const canStart = url.trim() !== '' && name.trim() !== '' && !creating && gemSupported

  // Main only accepts http(s), so a bare address like example.com gets https://
  const normalizedUrl = withScheme(url)

  const start = async (): Promise<void> => {
    if (!canStart) return
    setCreating(true)
    try {
      const result = await window.api.createQuickProject(normalizedUrl, rubyCommand)
      if (!result.success) {
        // Without Raider's gems a project can't be made: show the same help as at startup
        const missing = await findMissingGems()
        if (missing) setMissing(missing)
        else showErrorToast(t('quickRecord.error'), result.error)
        return
      }
      setProjectPath(result.projectPath)
      // After activation: switching projects clears the recorder's open test
      useRecorderStore.getState().startDraft(name.trim(), normalizedUrl, { recordOnOpen: true })
      onClose()
      navigate('/overview/tests/new')
    } catch (error) {
      showErrorToast(t('quickRecord.error'), String(error))
    } finally {
      setCreating(false)
    }
  }

  return ReactDOM.createPortal(
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div
        role="dialog"
        aria-label={t('quickRecord.title')}
        className="bg-white rounded-xl shadow-elevated w-full max-w-md p-6 space-y-4"
      >
        <h2 className="text-lg font-semibold text-neutral-dark">{t('quickRecord.title')}</h2>
        <InputField
          label={t('quickRecord.urlLabel')}
          placeholder={t('quickRecord.urlPlaceholder')}
          value={url}
          tooltip={t('tooltips.quickRecord.url')}
          onChange={(e) => setUrl(e.target.value)}
          disabled={creating}
          autoFocus
        />
        <InputField
          label={t('quickRecord.nameLabel')}
          placeholder={t('quickRecord.namePlaceholder')}
          value={name}
          tooltip={t('tooltips.quickRecord.name')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void start()}
          disabled={creating}
        />
        {!gemSupported && (
          <p role="alert" className="text-xs text-neutral-md">
            {t('newProject.gemNeedsUpdate')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="secondary" onClick={onClose} disabled={creating}>
            {t('quickRecord.cancel')}
          </Button>
          <Tooltip content={t('tooltips.quickRecord.start')} position="top">
            <Button onClick={() => void start()} disabled={!canStart}>
              {creating ? t('quickRecord.starting') : t('quickRecord.start')}
            </Button>
          </Tooltip>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default QuickRecordDialog
