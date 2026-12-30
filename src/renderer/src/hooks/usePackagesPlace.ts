import { useEffect, useState } from 'react'
import type { PackagesPlace } from '@shared/types/packages'

/**
 * Where packages would go: undefined until known, null when it can't be found out. For the open
 * project with `forProject`, else for the packages Raider itself needs. Asks only when `active`.
 */
export function usePackagesPlace(
  rubyCommand: string | null,
  forProject: boolean,
  active = true
): PackagesPlace | null | undefined {
  const [place, setPlace] = useState<PackagesPlace | null | undefined>(undefined)
  useEffect(() => {
    if (!active) return
    let current = true
    setPlace(undefined)
    const answer = (found: PackagesPlace | null): void => {
      if (current) setPlace(found)
    }
    if (rubyCommand === null) answer(null)
    else {
      window.api
        .getPackagesPlace(rubyCommand, forProject)
        .then(answer)
        .catch(() => answer(null))
    }
    return (): void => {
      current = false
    }
  }, [rubyCommand, forProject, active])
  return place
}
