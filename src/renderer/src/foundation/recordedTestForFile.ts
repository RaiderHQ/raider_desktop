import { testKeyOf, toRouteParam } from '@foundation/testKey'
import type { Test } from '@foundation/Types/test'
import type { Step } from '@shared/types/step'

const stripDot = (file: string): string => file.replace(/^\.\//, '')

/** The recorded test whose project file is this one, if any. */
export function recordedTestForFile(tests: Test[], file: string | undefined): Test | undefined {
  if (!file) return undefined
  const wanted = stripDot(file)
  return tests.find(
    (test) => test.ownership === 'recorded' && !!test.file && stripDot(test.file) === wanted
  )
}

/**
 * The steps Raider knows of the tests in this file, also when it was edited by hand since: they
 * tell whether it types a password.
 */
export function stepsForFile(tests: Test[], file: string | undefined): Step[] {
  if (!file) return []
  const wanted = stripDot(file)
  return tests
    .filter((test) => !!test.file && stripDot(test.file) === wanted)
    .flatMap(({ steps }) => steps)
}

/** The test page of a recorded test. */
export const fixInTestRoute = (testId: string): string =>
  `/overview/tests/${toRouteParam(testKeyOf({ name: '', testId, ownership: 'recorded', tags: [] }))}`
