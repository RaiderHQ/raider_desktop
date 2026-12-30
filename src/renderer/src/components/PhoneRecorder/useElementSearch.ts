import { useEffect, useState } from 'react'
import type { MobileScreen } from '@shared/types/mobileScreen'

const PAUSE_MS = 250
/** More outlines than this would only cover the picture */
export const MAX_OUTLINED = 200

export interface ElementSearch {
  text: string
  setText: (text: string) => void
  /** The numbers of the elements found; null while there is no answer for what was typed */
  found: number[] | null
  /** Those that are on the screen now */
  onScreen: number[]
}

/** Looks for text on the phone's screen, again on each new one. Main does the looking. */
export function useElementSearch(screen: MobileScreen | null, on: boolean): ElementSearch {
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<{ revision: number; text: string; found: number[] } | null>(
    null
  )
  const revision = screen?.revision
  useEffect(() => {
    if (!on) setText('')
  }, [on])
  useEffect((): (() => void) | void => {
    if (!on || revision === undefined || text.trim() === '') return
    let isOld = false
    const timer = window.setTimeout(() => {
      window.api
        .searchPhoneElements(revision, text)
        .then((found) => {
          if (!isOld) setAnswer({ revision, text, found })
        })
        .catch((error: unknown) => console.error('Searching the screen failed:', error))
    }, PAUSE_MS)
    return () => {
      isOld = true
      window.clearTimeout(timer)
    }
  }, [on, revision, text])
  const isFor = answer !== null && answer.revision === revision && answer.text === text
  const found = isFor && text.trim() !== '' ? answer.found : null
  return {
    text,
    setText,
    found,
    onScreen: (found ?? []).filter((element) => screen?.elements[element]?.visible)
  }
}
