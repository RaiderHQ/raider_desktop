import useProjectStore from '@foundation/Stores/projectStore'
import useRecorderStore from '@foundation/Stores/recorderStore'
import type { TestRecording } from './useTestRecording'

/**
 * Whether the website or phone being recorded shows. A phone does from the start: getting it
 * ready takes a while, and the user sees how far it is.
 */
export function useRecorderOpen({
  recordingUrl,
  preloadPath
}: Pick<TestRecording, 'recordingUrl' | 'preloadPath'>): boolean {
  const mobile = useProjectStore((s) => s.layout?.automation === 'appium')
  const hasTarget = useRecorderStore((s) => s.recordingTarget !== null)
  return mobile ? hasTarget : !!recordingUrl && !!preloadPath
}
