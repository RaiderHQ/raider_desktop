import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import ConfirmationModal from '@components/ConfirmationModal'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import { useRunStore } from '@foundation/Stores/runStore'
import type { AppiumSetupInfo, MobileCheck } from '@shared/types/mobile'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

interface SetUpAppiumProps {
  projectPath: string
  checks: MobileCheck[]
}

/**
 * What the app can do itself about a missing Appium: Set up Appium, which asks first, then its
 * progress with Cancel. Without Node.js only the link to get it.
 */
const SetUpAppium: React.FC<SetUpAppiumProps> = ({ projectPath, checks }) => {
  const { t, i18n } = useTranslation()
  const setup = useMobileStore((s) => s.setup)
  const error = useMobileStore((s) => s.setupError)
  const running = useRunStore((s) => s.isActive || s.isStarting)
  const [asking, setAsking] = useState<AppiumSetupInfo | null>(null)

  const noNode = checks.some((c) => c.id === 'appium' && !c.ok && c.problem === 'noNode')
  const missing = checks.some(
    (c) => (c.id === 'appium' || c.id === 'driver') && !c.ok && c.problem === 'notInstalled'
  )

  const ask = async (): Promise<void> => {
    const info = await window.api.getAppiumSetup(projectPath).catch(() => null)
    if (!info) toast.error(t('mobileSetup.error.failed'))
    else if (info.installing) useMobileStore.getState().resumeSetup()
    else setAsking(info)
  }

  if (setup) {
    return (
      <div className="flex items-center gap-3" role="status" data-testid="appium-setup-progress">
        <span className="text-sm text-neutral-dk">
          {setup.packages > 0
            ? t('mobileSetup.progress', { count: setup.packages })
            : t('mobileSetup.starting')}
        </span>
        <button className={buttonClass} onClick={() => void window.api.cancelAppiumSetup()}>
          {t('mobileSetup.cancel')}
        </button>
      </div>
    )
  }
  if (noNode) {
    return (
      <button className={buttonClass} onClick={() => void window.api.openDocs('nodejs.download')}>
        {t('mobileSetup.getNode')}
      </button>
    )
  }
  if (!missing) return null
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-status-err" data-testid="appium-setup-error">
          {t(`mobileSetup.error.${error}`)}
        </p>
      )}
      <button className={buttonClass} disabled={running} onClick={() => void ask()}>
        {t('mobileSetup.setUp')}
      </button>
      {asking && (
        <ConfirmationModal
          title={t('mobileSetup.confirm.title')}
          message={t('mobileSetup.confirm.message', {
            packages: new Intl.ListFormat(i18n.language).format(
              asking.packages.map(({ name, version }) => `${name} ${version}`)
            ),
            source: asking.source,
            size: asking.sizeMb,
            folder: asking.folder,
            interpolation: { escapeValue: false }
          })}
          confirmLabel={t('mobileSetup.confirm.download')}
          cancelLabel={t('mobileSetup.cancel')}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            setAsking(null)
            void useMobileStore.getState().setUpAppium(projectPath)
          }}
        />
      )}
    </>
  )
}

export default SetUpAppium
