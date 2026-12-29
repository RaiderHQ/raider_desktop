import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import Icon from '@components/Icon'
import CheckList from '@components/MobileSetup/CheckList'
import SetUpAppium from '@components/MobileSetup/SetUpAppium'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import { useRunStore } from '@foundation/Stores/runStore'

/** Why a recording on a phone didn't start: what is missing on this computer */
const PhoneNotReady: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const projectPath = useProjectStore((s) => s.projectPath)
  const checks = useMobileStore((s) => s.recordingNotReady)
  if (!checks || !projectPath) return null
  const missing = checks.filter(({ ok }) => !ok)
  return (
    <div
      data-testid="phone-not-ready"
      role="alert"
      className="flex flex-col gap-2 p-3 border border-neutral-bdr rounded-md bg-white"
    >
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-neutral-dark">
            {t(missing.length > 0 ? 'phoneRecorder.notReady' : 'phoneRecorder.readyNow')}
          </p>
          <CheckList checks={missing} />
        </div>
        <button
          aria-label={t('common.close')}
          className="p-1 text-neutral-md hover:text-neutral-dark transition-colors"
          onClick={() => useMobileStore.setState({ recordingNotReady: null })}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="flex gap-2 flex-wrap items-center">
        <SetUpAppium projectPath={projectPath} checks={checks} />
        {missing.some(({ id }) => id === 'app' || id === 'device') && (
          <button
            className="text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium"
            onClick={() => {
              useRunStore.getState().setDeviceFocusRequested(true)
              navigate('/overview')
            }}
          >
            {t('mobileRun.openDeviceSettings')}
          </button>
        )}
      </div>
    </div>
  )
}

export default PhoneNotReady
