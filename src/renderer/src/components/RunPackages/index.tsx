import React from 'react'
import { useTranslation } from 'react-i18next'
import Icon from '@components/Icon'
import InstallPackagesDialog from '@components/InstallPackagesDialog'
import { useRunStore } from '@foundation/Stores/runStore'

const SHOWN = 8
const RAIDER = 'ruby_raider'

/** The question a run ends with when packages are missing. Only its yes installs anything. */
export const RunPackagesDialog: React.FC = () => {
  const { t } = useTranslation()
  const asking = useRunStore((s) => s.askingPackages)
  const packages = useRunStore((s) => s.run?.finished?.packages)
  if (!asking || !packages) return null
  const { names, exact, place } = packages

  const rest = names.length - SHOWN
  const list = names.slice(0, SHOWN).join(', ')
  const shown = rest > 0 ? t('packages.andMore', { names: list, count: rest }) : list
  const what =
    names.length === 0
      ? t('packages.missing')
      : t(exact ? 'packages.missingNames' : 'packages.usesNames', { names: shown })

  return (
    <InstallPackagesDialog
      title={t('packages.title')}
      place={place}
      withRaider={!exact || names.includes(RAIDER)}
      after={t('packages.after')}
      onInstall={() => void useRunStore.getState().installPackages()}
      onCancel={() => useRunStore.getState().setAskingPackages(false)}
    >
      <p className="break-words">{what}</p>
    </InstallPackagesDialog>
  )
}

/** Where the run would be, after Not now: what is missing, and the way to install it later. */
export const RunPackagesMissing: React.FC = () => {
  const { t } = useTranslation()
  const starting = useRunStore((s) => s.isStarting)
  return (
    <div
      data-testid="packages-missing"
      role="status"
      className="flex items-start gap-3 p-3 border border-neutral-bdr rounded-md bg-white"
    >
      <div className="flex-1 min-w-0 space-y-1">
        <p className="text-sm font-medium text-neutral-dark">{t('run.result.needsPackages')}</p>
        <p className="text-sm text-neutral-dk">{t('packages.missing')}</p>
        <button
          className="text-xs px-2.5 py-1 rounded border border-neutral-bdr text-neutral-dk bg-white hover:bg-neutral-50 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          disabled={starting}
          onClick={() => useRunStore.getState().setAskingPackages(true)}
        >
          {t('packages.installLater')}
        </button>
      </div>
      <button
        aria-label={t('common.close')}
        className="p-1 rounded text-neutral-dk hover:bg-neutral-50 transition-colors"
        onClick={() => useRunStore.getState().hideCurrentRun()}
      >
        <Icon name="x" size={16} color="currentColor" className="inline-flex" />
      </button>
    </div>
  )
}
