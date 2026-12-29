import { vi, describe, it, expect, beforeEach } from 'vitest'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useRecorderStore from '@foundation/Stores/recorderStore'

describe('recorder state on project switch', () => {
  beforeEach(() => {
    // @ts-expect-error - Mocking window.api
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn().mockResolvedValue([])
    }
    useProjectStore.setState({ projectPath: '/a' })
  })

  it('clears the open test, read-only view and breakpoints', () => {
    useRecorderStore.setState({
      activeTestSaved: true,
      activeTest: { id: 't', name: 'T_A', url: '', steps: [] },
      readOnlyView: { file: 'spec/x_spec.rb', examples: [] },
      readOnlyTitle: 'X',
      breakpointIndex: 2,
      failedStepId: 'x'
    })
    useProjectStore.setState({ projectPath: '/b' })
    const s = useRecorderStore.getState()
    expect(s.activeTest).toBeNull()
    expect(s.activeTestSaved).toBe(false)
    expect(s.readOnlyView).toBeNull()
    expect(s.readOnlyTitle).toBeNull()
    expect(s.breakpointIndex).toBeNull()
    expect(s.failedStepId).toBeNull()
  })

  it("clears what a phone showed, and why a recording on it didn't start", () => {
    const screen = { revision: 1, os: 'ios', width: 1, height: 1, image: '', elements: [] } as const
    useMobileStore.setState({
      screen: { ...screen, elements: [] },
      recordingProblem: { error: 'sessionFailed' }
    })
    useProjectStore.setState({ projectPath: '/c' })
    expect(useMobileStore.getState()).toMatchObject({ screen: null, recordingProblem: null })
  })
})
