// What a phone recorded reaches the renderer twice: pushed as it happens, and as the answer to
// "what are you just doing?" when the recording stops. Each counts once.

import { nameSecretStep } from '@shared/secretSteps'
import type { PhoneRecorded } from '@shared/types/mobileScreen'
import type { Step } from '@shared/types/step'

const taken = new Set<string>()

/** False when it was there before */
export function takeRecorded({ step }: PhoneRecorded): boolean {
  if (taken.has(step.id)) return false
  taken.add(step.id)
  return true
}

export const takenSoFar = (): ReadonlySet<string> => new Set(taken)

export const forgetRecorded = (): void => taken.clear()

export function withRecorded(steps: Step[], event: PhoneRecorded): Step[] {
  // A secret step is named here, once: later moves, inserts and deletes never renumber it
  if (event.type === 'step') return [...steps, nameSecretStep(event.step, steps)]
  // Swipes that only brought an element into view become one step to it. When the user has
  // deleted them, there is nothing to replace
  const { swipes, step } = event
  const at = steps.findIndex(({ id }) => swipes.includes(id))
  if (at === -1) return steps
  const kept = steps.filter(({ id }) => !swipes.includes(id))
  return [...kept.slice(0, at), step, ...kept.slice(at)]
}
