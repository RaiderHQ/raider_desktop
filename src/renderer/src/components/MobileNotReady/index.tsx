import React from 'react'
import toast from 'react-hot-toast'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import CheckList from '@components/MobileSetup/CheckList'
import SetUpAppium from '@components/MobileSetup/SetUpAppium'
import useProjectStore from '@foundation/Stores/projectStore'
import {
  useRunStore,
  type MobileNotReady as NotReady,
  type UnsureDevice
} from '@foundation/Stores/runStore'

import IphoneProblem, { iphoneQuestion } from './IphoneProblem'

const buttonClass =
  'text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed'

/** What to change in the project's file, for tests that could run on a device nobody chose. */
const WhichDevice: React.FC<{ unsure: UnsureDevice }> = ({ unsure }) => {
  const { t } = useTranslation()
  if (unsure.reason === 'iphone') return <IphoneProblem problem={unsure.problem} />
  if (unsure.reason === 'anyPhone') {
    return (
      <div className="text-sm text-neutral-dk space-y-1">
        <p>{t('mobileRun.anyPhone.why')}</p>
        <p>{t('mobileRun.anyPhone.simulator')}</p>
        <p>{t('mobileRun.anyPhone.phone')}</p>
      </div>
    )
  }
  if (unsure.reason === 'unknownPhones') {
    return (
      <div className="text-sm text-neutral-dk space-y-1">
        <p>{t('mobileRun.unknownPhones.why')}</p>
        <p>{t('mobileRun.unknownPhones.tools')}</p>
        <p>{t('mobileRun.unknownPhones.add')}</p>
        <p>{t('mobileRun.otherPhone.where')}</p>
      </div>
    )
  }
  const { devices } = unsure
  return (
    <div className="text-sm text-neutral-dk space-y-1">
      <p>{t('mobileRun.otherPhone.why')}</p>
      <p>{t('mobileRun.otherPhone.add', { count: devices.length })}</p>
      {devices.map((id) => (
        <code
          key={id}
          className="block w-fit max-w-full break-all select-text rounded bg-neutral-50 px-2 py-1"
        >
          {`udid: "${id}"`}
        </code>
      ))}
      <p>{t('mobileRun.otherPhone.where')}</p>
    </div>
  )
}

/** Why a mobile run didn't start, one line for each thing that is missing, and the ways forward. */
const MobileNotReady: React.FC<{ notReady: NotReady }> = ({ notReady }) => {
  const { t } = useTranslation()
  const starting = useRunStore((s) => s.isStarting)
  const projectPath = useProjectStore((s) => s.projectPath)
  const { checks, unsure, iphone, scope, origin } = notReady
  const missing = checks.filter((check) => !check.ok)
  const problem = unsure?.reason === 'iphone' ? unsure.problem : null
  const question = problem && iphoneQuestion(problem)
  const inSettings =
    missing.some(({ id }) => id === 'app' || id === 'device' || id === 'signing') ||
    problem?.reason === 'notChosen' ||
    problem?.reason === 'macOnly'

  const title = (): string => {
    if (question) return t('mobileRun.iphone.askTitle')
    if (problem) return t('mobileRun.iphone.title')
    return t(unsure || missing.length > 0 ? 'mobileRun.title' : 'mobileSetup.allReady')
  }

  const agree = async (): Promise<void> => {
    // Whatever main answers, the run asks again when this yes doesn't fit any more
    try {
      await window.api.answerIphoneQuestion(problem?.iphone.question ?? '')
      start(false)
    } catch (error) {
      console.error('Saving the answer failed:', error)
      toast.error(t('mobileRun.iphone.notSaved'))
    }
  }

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
          <p className="text-sm font-medium text-neutral-dark">{title()}</p>
          {unsure ? <WhichDevice unsure={unsure} /> : <CheckList checks={missing} />}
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
        {question ? (
          <>
            <button className={buttonClass} disabled={starting} onClick={() => void agree()}>
              {t(`mobileRun.iphone.${question}`)}
            </button>
            <button
              className={buttonClass}
              onClick={() => useRunStore.getState().dismissNotReady()}
            >
              {t('common.cancel')}
            </button>
          </>
        ) : (
          <button className={buttonClass} disabled={starting} onClick={() => start(false)}>
            {t('mobileRun.tryAgain')}
          </button>
        )}
        {projectPath && <SetUpAppium projectPath={projectPath} checks={checks} />}
        {inSettings && (
          <button
            className={buttonClass}
            onClick={() => useRunStore.getState().setDeviceFocusRequested(true)}
          >
            {t('mobileRun.openDeviceSettings')}
          </button>
        )}
        {!unsure && !iphone && missing.length > 0 && (
          // For a project whose own code uses an Appium somewhere else, or that names a real phone.
          // It still stops when the tests could run on a device nobody chose
          <button className={buttonClass} disabled={starting} onClick={() => start(true)}>
            {t('mobileRun.runAnyway')}
          </button>
        )}
      </div>
    </div>
  )
}

export default MobileNotReady
