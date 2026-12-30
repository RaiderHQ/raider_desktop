import { useEffect, useRef, type RefObject } from 'react'

const hasLostIt = (element: HTMLElement): boolean =>
  !element.isConnected || element.matches(':disabled')

/**
 * Keeps the keyboard's place while the phone is busy. The browser takes the focus from a button
 * that is disabled or goes away: it comes back to that button, or to the one of that name in its
 * place, and else goes to `fallback` once `settled`.
 */
export function useKeptFocus(
  area: RefObject<HTMLElement>,
  fallback: RefObject<HTMLElement>,
  settled: boolean
): void {
  const last = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const onFocus = ({ target }: FocusEvent): void => {
      last.current = target instanceof HTMLElement && area.current?.contains(target) ? target : null
    }
    const onBlur = ({ target }: FocusEvent): void => {
      // The user went somewhere else
      if (target === last.current && last.current && !hasLostIt(last.current)) last.current = null
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onBlur)
    return (): void => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onBlur)
    }
  }, [area])

  // After each render, as any of them can disable the button or bring it back
  useEffect(() => {
    const had = last.current
    const { activeElement } = document
    if (!had) return
    if (activeElement !== document.body && !(activeElement === had && hasLostIt(had))) return
    const isSame = (button: HTMLButtonElement): boolean =>
      !button.disabled && button.textContent === had.textContent
    const again = hasLostIt(had)
      ? had instanceof HTMLButtonElement &&
        Array.from(area.current?.querySelectorAll('button') ?? []).find(isSame)
      : had
    const next = again || (settled ? fallback.current : null)
    next?.focus({ preventScroll: true })
  })
}
