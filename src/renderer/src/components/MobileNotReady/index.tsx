import React from 'react'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import CheckList from '@components/MobileSetup/CheckList'
import SetUpAppium from '@components/MobileSetup/SetUpAppium'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore, type MobileNotReady as NotReady } from '@foundation/Stores/runStore'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

/** Why a mobile run didn't start, one line for each thing that is missing, and the ways forward. */
const MobileNotReady: React.FC<{ notReady: NotReady }> = ({ notReady }) => {
  const { t } = useTranslation()
  const starting = useRunStore((s) => s.isStarting)
  const projectPath = useProjectStore((s) => s.projectPath)
  const { checks, scope, origin } = notReady
  const missing = checks.filter((check) => !check.ok)
  const inSettings = missing.some(({ id }) => id === 'app' || id === 'device')
  const canSkip = missing.length > 0 && missing.every((check) => !check.ok && check.canSkip)

  const start = (skipMobileCheck: boolean): void => {
    void useRunStore.getState().start(scope, origin, { skipMobileCheck })
  }

  return (
    <div
      data-testid="mobile-not-ready"
      role="alert"
      className="flex flex-col gap-2 p-3 border border-neutral-bdr rounded-md bg-white"
    >
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-neutral-dark">
            {t(missing.length > 0 ? 'mobileRun.title' : 'mobileSetup.allReady')}
          </p>
          <CheckList checks={missing} />
        </div>
        <button
          aria-label={t('common.close')}
          className="p-1 text-neutral-md hover:text-neutral-dark transition-colors"
          onClick={() => useRunStore.getState().dismissNotReady()}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="flex gap-2 flex-wrap items-center">
        <button className={buttonClass} disabled={starting} onClick={() => start(false)}>
          {t('mobileRun.tryAgain')}
        </button>
        {projectPath && <SetUpAppium projectPath={projectPath} checks={checks} />}
        {inSettings && (
          <button
            className={buttonClass}
            onClick={() => useRunStore.getState().setDeviceFocusRequested(true)}
          >
            {t('mobileRun.openDeviceSettings')}
          </button>
        )}
        {canSkip && (
          // For a project whose own code connects to an Appium somewhere else, or a real phone
          <button className={buttonClass} disabled={starting} onClick={() => start(true)}>
            {t('mobileRun.runAnyway')}
          </button>
        )}
      </div>
    </div>
  )
}

export default MobileNotReady
