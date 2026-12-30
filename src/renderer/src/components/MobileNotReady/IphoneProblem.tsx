import React from 'react'
import { useTranslation } from 'react-i18next'
import type { IphoneProblem as Problem } from '@shared/types/mobile'

/** The questions, which a yes answers; everything else has to be put right first */
export const iphoneQuestion = ({ reason, iphone }: Problem): 'replace' | 'delete' | null => {
  if (!iphone.question) return null
  if (reason === 'askReplace') return 'replace'
  return reason === 'askDelete' ? 'delete' : null
}

const IphoneProblem: React.FC<{ problem: Problem }> = ({ problem: { reason, iphone } }) => {
  const { t } = useTranslation()
  const { app, line, phone = t('mobileRun.iphone.anIphone') } = iphone
  return (
    <p className="text-sm text-neutral-dk break-words">
      {t(`mobileRun.iphone.${reason}`, { app, phone, line })}
    </p>
  )
}

export default IphoneProblem
