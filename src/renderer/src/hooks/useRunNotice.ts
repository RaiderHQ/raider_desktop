import { useMobileStore } from '@foundation/Stores/mobileStore'
import { panelRoute, useRunStore } from '@foundation/Stores/runStore'

/** Whether a run started from this route is being prepared on a phone, or didn't start. */
export function useRunNotice(route: string): boolean {
  const preparing = useMobileStore((s) => s.preparing !== null)
  const startingHere = useRunStore((s) => panelRoute(s.startingFrom) === route)
  const notReadyHere = useRunStore((s) => panelRoute(s.notReady?.origin) === route)
  return (preparing && startingHere) || notReadyHere
}
