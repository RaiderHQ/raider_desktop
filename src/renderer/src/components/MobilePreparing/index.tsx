import React from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileStore } from '@foundation/Stores/mobileStore'

/** What is being started before a mobile run or recording begins, with Cancel. */
const MobilePreparing: React.FC<{ onCancel?: () => void }> = ({
  onCancel = (): void => void window.api.cancelMobilePrepare()
}) => {
  const { t } = useTranslation()
  const preparing = useMobileStore((s) => s.preparing)
  if (!preparing) return null
  return (
    <div
      data-testid="mobile-preparing"
      role="status"
      className="flex items-center gap-3 p-3 border border-neutral-bdr rounded-md bg-white"
    >
      <span className="flex-1 min-w-0 text-sm text-neutral-dark break-words">
        {t(`mobileRun.step.${preparing.step}`, { device: preparing.device })}
      </span>
      <button
        className="text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium"
        onClick={onCancel}
      >
        {t('run.cancel')}
      </button>
    </div>
  )
}

export default MobilePreparing
