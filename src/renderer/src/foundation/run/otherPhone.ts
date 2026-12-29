// Tests of a project for both kinds of phone were each recorded on one of them.

import useProjectStore from '@foundation/Stores/projectStore'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import type { TestRow } from '@foundation/testKey'
import type { MobileOs } from '@shared/types/mobile'
import type { RunScope } from '@shared/types/runEvents'

export interface OtherPhone {
  recordedOn: MobileOs
  count: number
}

function isIn(scope: RunScope, { file, tags }: TestRow): boolean {
  switch (scope.kind) {
    case 'all':
      return true
    case 'files':
      return scope.files.includes(file ?? '')
    case 'locations':
      return scope.locations.some((location) => location.replace(/:\d+$/, '') === file)
    case 'tags':
      return scope.tags.some((tag) => tags.includes(tag))
  }
}

/** The tests in `scope` that need one kind of phone; the list says so only in a project for both */
export const recordedIn = (scope: RunScope): TestRow[] =>
  (useTestsListStore.getState().rows ?? []).filter((row) => row.os && isIn(scope, row))

/** Which of them were recorded on the kind of phone that the project doesn't run on now */
export async function onOtherPhone(rows: TestRow[]): Promise<OtherPhone | null> {
  const { projectPath } = useProjectStore.getState()
  if (!projectPath) return null
  try {
    const settings = await window.api.getDeviceSettings(projectPath)
    if ('error' in settings || !settings.runOn) return null
    // The answer is about a project that may no longer be open
    if (useProjectStore.getState().projectPath !== projectPath) return null
    const others = rows.filter(({ os }) => os !== settings.runOn)
    const recordedOn = others[0]?.os
    return recordedOn ? { recordedOn, count: others.length } : null
  } catch (error) {
    console.error('Reading the device settings failed:', error)
    return null
  }
}
