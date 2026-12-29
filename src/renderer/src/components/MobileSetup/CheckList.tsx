import React from 'react'
import { useTranslation } from 'react-i18next'
import { FaCheckCircle, FaExclamationCircle } from 'react-icons/fa'
import type { MobileCheck } from '@shared/types/mobile'
import { problemText } from './checkMessage'

/** What testing on a phone needs, each ready or with what to do about it. */
const CheckList: React.FC<{ checks: MobileCheck[] }> = ({ checks }) => {
  const { t } = useTranslation()
  return (
    <ul className="space-y-1">
      {checks.map((check) => (
        <li
          key={check.id}
          data-testid={`mobile-check-${check.id}`}
          className="flex items-start gap-2 text-sm"
        >
          {check.ok ? (
            <FaCheckCircle aria-hidden className="mt-1 shrink-0 text-status-ok" size={12} />
          ) : (
            <FaExclamationCircle aria-hidden className="mt-1 shrink-0 text-status-err" size={12} />
          )}
          <span className="min-w-0 break-words text-neutral-dk">
            <span className="font-medium text-neutral-dark">
              {t(`mobileSetup.check.${check.id}`)}
            </span>
            {': '}
            {problemText(t, check) ?? t('mobileSetup.ok')}
          </span>
        </li>
      ))}
    </ul>
  )
}

export default CheckList
