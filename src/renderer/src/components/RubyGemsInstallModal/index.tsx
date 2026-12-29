import React from 'react'
import { useTranslation } from 'react-i18next'
import DocsLink from '@components/DocsLink'
import InstallPackagesDialog from '@components/InstallPackagesDialog'
import useRubyStore from '@foundation/Stores/rubyStore'
import { usePackagesPlace } from '../../hooks/usePackagesPlace'

interface RubyGemsInstallModalProps {
  onInstall: () => void
  onClose: () => void
  missingGems: string[]
  /** The Ruby the packages go into; the last check's when left out */
  gemPrefix?: string
}

/** Asks before installing the packages Raider itself needs. */
const RubyGemsInstallModal: React.FC<RubyGemsInstallModalProps> = ({
  onInstall,
  onClose,
  missingGems,
  gemPrefix
}) => {
  const { t } = useTranslation()
  const checkedPrefix = useRubyStore((s) => s.gemPrefix)
  const place = usePackagesPlace(gemPrefix ?? checkedPrefix, false)

  return (
    <InstallPackagesDialog
      title={t('recorder.rubyGemsInstallModal.title')}
      place={place}
      withRaider={missingGems.includes('ruby_raider')}
      installLabel={t('recorder.rubyGemsInstallModal.yes')}
      notNowLabel={t('recorder.rubyGemsInstallModal.no')}
      footerStart={
        <DocsLink id="docs.install" topic={t('docs.topics.install')} className="mr-auto" />
      }
      onInstall={onInstall}
      onCancel={onClose}
    >
      <p className="break-words">
        {t('recorder.rubyGemsInstallModal.message', { missingGems: missingGems.join(', ') })}
      </p>
    </InstallPackagesDialog>
  )
}

export default RubyGemsInstallModal
