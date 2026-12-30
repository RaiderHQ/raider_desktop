import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom'
import { useTranslation } from 'react-i18next'
import Button from '@components/Button'
import type { PackagesPlace } from '@shared/types/packages'

interface InstallPackagesDialogProps {
  title: string
  /** What is installed and why */
  children: React.ReactNode
  /** Where it goes; null when Ruby couldn't say, undefined while that is being found out */
  place: PackagesPlace | null | undefined
  /** Ruby Raider itself is, or may be, among the packages */
  withRaider: boolean
  /** What happens after either answer */
  after?: string
  installLabel?: string
  /** Beside the buttons, on the left */
  footerStart?: React.ReactNode
  onInstall: () => void
  /** Not now, Escape and a click outside: nothing is installed */
  onCancel: () => void
}

/** Asks before packages go into the Ruby on this computer: which, where, and who else uses it. */
const InstallPackagesDialog: React.FC<InstallPackagesDialogProps> = ({
  title,
  children,
  place,
  withRaider,
  after,
  installLabel,
  footerStart,
  onInstall,
  onCancel
}) => {
  const { t } = useTranslation()
  const titleId = useId()
  const bodyId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  // In a low window the text doesn't fit, and a keyboard can scroll only what it can reach
  const [scrolls, setScrolls] = useState(false)
  const measure = (): void => {
    const body = bodyRef.current
    if (body) setScrolls(body.scrollHeight > body.clientHeight)
  }
  // After every render: the place comes later than the rest
  useLayoutEffect(measure)
  useEffect(() => {
    window.addEventListener('resize', measure)
    return (): void => window.removeEventListener('resize', measure)
  }, [])

  // Focus starts on Not now, so a key pressed for the page behind never installs anything
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.querySelector<HTMLButtonElement>('[data-not-now] button')?.focus()
    return (): void => previous?.focus?.()
  }, [])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== 'Tab') return
    const all = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], [tabindex="0"]'
      ) ?? []
    )
    const first = all[0]
    const last = all[all.length - 1]
    // Also on the panel or a text that fits, after a click there
    const outside = !all.includes(document.activeElement as HTMLElement)
    if (e.shiftKey && (outside || document.activeElement === first)) {
      e.preventDefault()
      last?.focus()
    } else if (!e.shiftKey && (outside || document.activeElement === last)) {
      e.preventDefault()
      first?.focus()
    }
  }

  const folder = place && (
    <code className="block select-text break-all rounded bg-neutral-50 border border-neutral-bdr px-3 py-2 text-xs text-neutral-dark">
      {place.folder}
    </code>
  )

  return ReactDOM.createPortal(
    <div
      className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onKeyDown={onKeyDown}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-testid="install-packages"
        // Takes the focus of a click on the text, so that Escape still reaches this dialog
        tabIndex={-1}
        className="bg-white rounded-xl shadow-elevated w-full max-w-lg max-h-[90vh] flex flex-col focus:outline-none"
      >
        <div className="px-6 py-4 border-b border-neutral-bdr">
          <h2 id={titleId} className="text-lg font-semibold text-neutral-dark break-words">
            {title}
          </h2>
        </div>
        <div
          id={bodyId}
          ref={bodyRef}
          role={scrolls ? 'region' : undefined}
          aria-label={scrolls ? t('packages.details') : undefined}
          // -1 rather than none: it keeps a focus it already has when the window grows
          tabIndex={scrolls ? 0 : -1}
          className="px-6 py-4 space-y-3 overflow-y-auto text-sm text-neutral-dk focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ruby"
        >
          {children}
          <div role="status" className="space-y-3">
            {place === undefined && <p>{t('packages.finding')}</p>}
            {place === null && <p>{t('packages.placeUnknown')}</p>}
            {place && !place.shared && (
              <>
                <p>{t('packages.ownFolder')}</p>
                {folder}
                <p>{t('packages.rubyStays')}</p>
              </>
            )}
            {place?.shared && (
              <>
                <p>{t('packages.shared', { version: place.rubyVersion })}</p>
                {folder}
                <p>{t('packages.othersUseIt')}</p>
              </>
            )}
            {withRaider && place !== undefined && place?.shared !== false && (
              <p>{t('packages.raiderChanges')}</p>
            )}
          </div>
          {after && <p>{after}</p>}
        </div>
        <div className="border-t border-neutral-bdr px-6 py-4 flex items-center justify-end gap-2">
          {footerStart}
          <span data-not-now>
            <Button onClick={onCancel} type="secondary">
              {t('packages.notNow')}
            </Button>
          </span>
          <Button onClick={onInstall} disabled={place === undefined}>
            {installLabel ?? t('packages.install')}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default InstallPackagesDialog
