import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FaChevronDown, FaChevronRight } from 'react-icons/fa'
import Tooltip from '@components/Tooltip'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import { panelRoute, useRunStore } from '@foundation/Stores/runStore'
import CheckList from './CheckList'
import SetUpAppium from './SetUpAppium'

/**
 * Overview's checklist for a mobile project: what testing on a phone needs on this computer.
 * Open while something is missing, one line once everything is ready.
 */
const MobileSetup: React.FC<{ projectPath: string }> = ({ projectPath }) => {
  const { t } = useTranslation()
  const readiness = useMobileStore((s) => s.readiness)
  // A run that didn't start shows the same list in its own panel
  const shownByRun = useRunStore((s) => panelRoute(s.notReady?.origin) === '/overview')
  const [toggled, setToggled] = useState<boolean | null>(null)
  const [checking, setChecking] = useState(false)

  const check = async (): Promise<void> => {
    setChecking(true)
    await useMobileStore.getState().refresh(projectPath)
    setChecking(false)
  }

  const current = readiness?.projectPath === projectPath ? readiness : null
  const checks = current?.checks ?? null
  const missing = checks?.filter(({ ok }) => !ok).length ?? 0

  useEffect(() => {
    void check()
    void window.api
      .getAppiumSetup(projectPath)
      .then((info) => info?.installing && useMobileStore.getState().resumeSetup())
      .catch(() => undefined)
  }, [projectPath])

  // Something was missing: the user may come back from installing it
  useEffect(() => {
    if (missing === 0) return undefined
    const onFocus = (): void => {
      if (useMobileStore.getState().isStale()) void check()
    }
    window.addEventListener('focus', onFocus)
    return (): void => window.removeEventListener('focus', onFocus)
  }, [missing > 0, projectPath])

  if (shownByRun || !checks || checks.length === 0) return null
  const status =
    missing > 0
      ? t('mobileSetup.missing', { count: missing })
      : t(current?.otherDevice ? 'mobileSetup.allButDevice' : 'mobileSetup.allReady')
  const open = toggled ?? missing > 0

  return (
    <div
      data-testid="mobile-setup"
      className="border border-neutral-bdr rounded-lg bg-neutral-50 px-4 py-2 mb-3 space-y-2"
    >
      <div className="flex items-center gap-3">
        <Tooltip content={t('tooltips.mobileSetup.toggle')} position="right">
          <button
            type="button"
            onClick={() => setToggled(!open)}
            aria-expanded={open}
            className="flex items-center gap-1 text-sm font-semibold text-neutral-dark hover:text-ruby transition-colors"
          >
            {open ? <FaChevronDown size={10} /> : <FaChevronRight size={10} />}
            {t('mobileSetup.title')}
          </button>
        </Tooltip>
        <span className="flex-1 text-sm text-neutral-md">{status}</span>
        <button
          type="button"
          disabled={checking}
          onClick={() => void check()}
          className="text-xs text-ruby hover:underline disabled:opacity-50"
        >
          {t('mobileSetup.checkAgain')}
        </button>
      </div>
      {current?.otherDevice && (
        <p data-testid="mobile-other-device" className="text-sm text-neutral-dk">
          {t('mobileSetup.otherDevice')}
        </p>
      )}
      {open && (
        <>
          <CheckList checks={checks} />
          <SetUpAppium projectPath={projectPath} checks={checks} />
        </>
      )}
    </div>
  )
}

export default MobileSetup
