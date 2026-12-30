import { useSyncExternalStore } from 'react'

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** Whether the window is at least this wide */
export const useWindowAtLeast = (width: number): boolean =>
  useSyncExternalStore(subscribe, () => window.innerWidth >= width)
