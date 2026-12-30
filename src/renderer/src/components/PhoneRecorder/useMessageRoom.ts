import { useCallback, useRef, type RefObject } from 'react'

/**
 * A message that sticks to the bottom of what scrolls lies over it. This keeps what has the
 * keyboard out from under it: by scrolling that far when it gets the focus, and when the message
 * comes later.
 */
export function useMessageRoom(): {
  area: RefObject<HTMLDivElement>
  /** For the message; it can come and go */
  message: (element: HTMLElement | null) => void
} {
  const area = useRef<HTMLDivElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const message = useCallback((element: HTMLElement | null): void => {
    observer.current?.disconnect()
    observer.current = null
    if (!element) {
      if (area.current) area.current.style.scrollPaddingBottom = ''
      return
    }
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(() => {
      const scrolled = area.current
      if (!scrolled) return
      const covered = element.getBoundingClientRect()
      scrolled.style.scrollPaddingBottom = `${covered.height}px`
      const focused = document.activeElement
      if (covered.height === 0 || !focused || !scrolled.contains(focused)) return
      const { top, bottom } = focused.getBoundingClientRect()
      // Somewhere else the user has scrolled away from it, and stays there
      if (top < covered.bottom && bottom > covered.top) focused.scrollIntoView({ block: 'nearest' })
    })
    observer.current.observe(element)
  }, [])
  return { area, message }
}
