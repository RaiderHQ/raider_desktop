import { useCallback, useEffect, useRef, useState } from 'react'
import {
  canUse,
  type InspectAnswer,
  type InspectedElement,
  type InspectFinds,
  type InspectWhich,
  type ProofAnswer
} from '@shared/types/inspect'
import type { MobileHint, MobileScreen } from '@shared/types/mobileScreen'

/** 'later': the phone was busy with something else, so it is asked again after that */
type Asked = InspectFinds | 'asking' | 'later'

const isAnswer = (asked: Asked | undefined): asked is InspectFinds => typeof asked === 'object'

export interface Inspector {
  /** The selected element; null also while the picture is newer than it */
  selected: InspectedElement | null
  /** The number of the chosen option; -1 when there is none */
  chosen: number
  /** What an option finds: on the phone when it was asked, else in the tree */
  findsOf: (option: number) => InspectFinds
  stateOf: (option: number) => 'notAsked' | 'asking' | 'asked'
  /** None of the options finds it on the phone */
  noneLeft: boolean
  hint: MobileHint | 'gone' | null
  /** What was selected is still looked for on the new screen */
  looking: boolean
  select: (which: InspectWhich) => void
  choose: (option: number) => void
  askAll: () => void
  clear: () => void
}

/**
 * What is selected in Inspect. The window only has numbers: main knows the elements and options,
 * and an answer that came too late for the picture is dropped.
 */
export function useInspector(screen: MobileScreen | null, on: boolean, busy: boolean): Inspector {
  const [selected, setSelected] = useState<InspectedElement | null>(null)
  const [chosen, setChosen] = useState(-1)
  const [asked, setAsked] = useState<Record<number, Asked>>({})
  const [hint, setHint] = useState<Inspector['hint']>(null)
  // Someone who chose an option wants that one, also when it turns out not to work
  const [choseIt, setChoseIt] = useState(false)
  // Which selection is the latest: the answers about an earlier one are dropped
  const latest = useRef(0)
  const revision = screen?.revision ?? 0

  const clear = useCallback((): void => {
    latest.current++
    setSelected(null)
    setChosen(-1)
    setAsked({})
    setChoseIt(false)
    setHint(null)
  }, [])

  const select = useCallback(
    async (which: InspectWhich): Promise<void> => {
      const token = ++latest.current
      let answer: InspectAnswer
      try {
        answer = await window.api.inspectPhoneElement(revision, which)
      } catch (error) {
        console.error('Inspecting an element failed:', error)
        answer = { hint: 'failed' }
      }
      if (token !== latest.current) return
      const element = 'hint' in answer ? null : answer
      const isKept = 'again' in which && element?.kept === true
      setSelected(element)
      setChosen(element?.chosen ?? -1)
      setAsked({})
      setChoseIt((chose) => chose && isKept)
      setHint('hint' in answer ? answer.hint : null)
    },
    [revision]
  )

  // A new screen: the same element is looked for there
  const last = useRef({ selected, chosen })
  last.current = { selected, chosen }
  useEffect(() => {
    if (!on || !last.current.selected) return
    void select({ again: Math.max(last.current.chosen, 0) })
  }, [select])

  useEffect(() => {
    if (!on) clear()
  }, [on, clear])

  const isShown = selected !== null && selected.revision === revision
  const element = selected?.element

  /** False when it wasn't asked */
  const ask = useCallback(
    async (option: number): Promise<boolean> => {
      if (element === undefined) return false
      const token = latest.current
      setAsked((all) => ({ ...all, [option]: 'asking' }))
      let answer: ProofAnswer
      try {
        answer = await window.api.provePhoneOption(revision, element, option)
      } catch (error) {
        console.error('Checking an option failed:', error)
        answer = { hint: 'failed' }
      }
      if (token !== latest.current) return false
      const finds = answer && !('hint' in answer) ? answer : null
      setAsked((all) => ({ ...all, [option]: finds ?? 'later' }))
      if (answer && 'hint' in answer) setHint(answer.hint)
      return finds !== null
    },
    [revision, element]
  )

  // Only the chosen one is asked by itself: some are slow, and the phone answers one at a time
  const isUnasked = asked[chosen] === undefined
  useEffect(() => {
    if (on && !busy && isShown && chosen >= 0 && isUnasked) void ask(chosen)
  }, [on, busy, isShown, chosen, isUnasked, ask])

  // What the phone was too busy for is asked again
  useEffect(() => {
    if (busy) return
    setAsked((all) =>
      Object.fromEntries(Object.entries(all).filter(([, state]) => state !== 'later'))
    )
  }, [busy])

  const treeFinds = (option: number): InspectFinds =>
    selected?.options[option]?.finds ?? { count: 0, what: 'none' }
  const findsOf = (option: number): InspectFinds => {
    const state = asked[option]
    return isAnswer(state) ? state : treeFinds(option)
  }

  // As the recorder does: the next best one, when the phone says that this one is no good. The
  // phone has the last word on those too that can't be used by the tree
  const isWrong = isShown && chosen >= 0 && isAnswer(asked[chosen]) && !canUse(findsOf(chosen))
  const all = isShown ? [...selected.options.keys()] : []
  const best = all.find((option) => canUse(findsOf(option)))
  const next = isWrong ? (best ?? all.find((option) => !isAnswer(asked[option])) ?? -1) : -1
  useEffect(() => {
    if (!choseIt && next !== -1) setChosen(next)
  }, [choseIt, next])

  return {
    selected: isShown ? selected : null,
    chosen,
    findsOf,
    stateOf: (option) =>
      asked[option] === 'asking' ? 'asking' : isAnswer(asked[option]) ? 'asked' : 'notAsked',
    noneLeft: isWrong && next === -1,
    hint,
    looking: selected !== null && !isShown,
    select: (which) => void select(which),
    choose: (option): void => {
      setChoseIt(true)
      setChosen(option)
    },
    askAll: async (): Promise<void> => {
      const token = latest.current
      for (const option of selected?.options.keys() ?? []) {
        if (asked[option] !== undefined && asked[option] !== 'later') continue
        // Stops as soon as the phone has something else to do
        if (!(await ask(option)) || token !== latest.current) return
      }
    },
    clear
  }
}
