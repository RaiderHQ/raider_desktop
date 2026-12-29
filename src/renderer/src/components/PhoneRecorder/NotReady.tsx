import React from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import Icon from '@components/Icon'
import CheckList from '@components/MobileSetup/CheckList'
import SetUpAppium from '@components/MobileSetup/SetUpAppium'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useRunStore } from '@foundation/Stores/runStore'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

// These are put right in the device settings
const IN_SETTINGS = ['noPlatform', 'noPhone', 'otherPlatform', 'sessionFailed']

/** Why a recording on a phone didn't start, and the ways forward */
const PhoneNotReady: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const projectPath = useProjectStore((s) => s.projectPath)
  const problem = useMobileStore((s) => s.recordingProblem)
  const busy = useRecorderStore((s) => s.recordingTarget !== null)
  if (!problem || !projectPath) return null
  const missing = 'checks' in problem ? problem.checks.filter(({ ok }) => !ok) : []
  const inSettings =
    'error' in problem
      ? IN_SETTINGS.includes(problem.error)
      : missing.some(({ id }) => id === 'app' || id === 'device')
  const title =
    'error' in problem ? 'notStartedTitle' : missing.length > 0 ? 'notReady' : 'readyNow'
  return (
    <div
      data-testid="phone-not-ready"
      role="alert"
      className="flex flex-col gap-2 p-3 border border-neutral-bdr rounded-md bg-white"
    >
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0 space-y-1">
          <p className="text-sm font-medium text-neutral-dark">{t(`phoneRecorder.${title}`)}</p>
          {'error' in problem ? (
            <p className="text-sm text-neutral-dk">
              {t(`phoneRecorder.notStarted.${problem.error}`)}
            </p>
          ) : (
            <CheckList checks={missing} />
          )}
        </div>
        <button
          aria-label={t('common.close')}
          className="p-1 text-neutral-md hover:text-neutral-dark transition-colors"
          onClick={() => useMobileStore.setState({ recordingProblem: null })}
        >
          <Icon name="x" size={12} />
        </button>
      </div>
      <div className="flex gap-2 flex-wrap items-center">
        {problem.retry && (
          <button className={buttonClass} disabled={busy} onClick={problem.retry}>
            {t('mobileRun.tryAgain')}
          </button>
        )}
        {'checks' in problem && <SetUpAppium projectPath={projectPath} checks={problem.checks} />}
        {inSettings && (
          <button
            className={buttonClass}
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
