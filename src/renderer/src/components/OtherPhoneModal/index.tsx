import React from 'react'
import { useTranslation } from 'react-i18next'
import ConfirmationModal from '@components/ConfirmationModal'
import { useRunStore } from '@foundation/Stores/runStore'

/** Asks before a run of tests that were recorded on the other kind of phone */
const OtherPhoneModal: React.FC = () => {
  const { t } = useTranslation()
  const run = useRunStore((s) => s.otherPhone)
  if (!run) return null
  const { recordedOn, count, scope } = run
  const isOne = scope.kind === 'files' && scope.files.length === 1
  return (
    <ConfirmationModal
      title={t('phoneRecorder.otherPhone.title')}
      message={
        isOne
          ? t(`phoneRecorder.otherPhone.${recordedOn}`)
          : t(`phoneRecorder.otherPhone.some.${recordedOn}`, { count })
      }
      confirmLabel={t('mobileRun.runAnyway')}
      cancelLabel={t('common.cancel')}
      onConfirm={run.go}
      onCancel={() => useRunStore.getState().dismissOtherPhone()}
    />
  )
}

export default OtherPhoneModal
