import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import useRecorderStore from '@foundation/Stores/recorderStore'
import RecordingLayout from '@components/TestPage/RecordingLayout'
import { RECORDER_PARTITION } from '@shared/recorderSession'

vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string) => string } => ({ t: (key: string): string => key })
}))

const actions = { cancelReplay: vi.fn(), recordAgain: vi.fn(), isRecordingAgain: false }

describe('RecordingLayout', () => {
  it('loads the recorded website in its own session, apart from the app', () => {
    const { container } = render(
      <RecordingLayout
        steps={null}
        recording={{
          recordingUrl: 'https://example.com',
          preloadPath: '/app/out/preload/recorderPreload.js',
          ...actions
        }}
        onStop={vi.fn()}
        isReplaying={false}
      />
    )
    const webview = container.querySelector('webview')!
    expect(RECORDER_PARTITION).toBe('persist:recorder')
    expect(webview.getAttribute('partition')).toBe(RECORDER_PARTITION)
    expect(webview.getAttribute('preload')).toBe('file:///app/out/preload/recorderPreload.js')
  })

  it('ends getting a phone ready again by saving, as nothing is saved yet', () => {
    act(() => useRecorderStore.getState().setIsReplayingToBreakpoint(true))
    const onStop = vi.fn()
    const again = { ...actions, cancelReplay: vi.fn(), isRecordingAgain: true }
    const view = render(layout({ recording: again, onStop, isReplaying: true }))
    fireEvent.click(screen.getByText('recorder.breakpoint.stopReplay'))
    expect(onStop).toHaveBeenCalled()
    expect(again.cancelReplay).not.toHaveBeenCalled()
    view.rerender(
      layout({ recording: { ...again, isRecordingAgain: false }, onStop, isReplaying: true })
    )
    fireEvent.click(screen.getByText('recorder.breakpoint.stopReplay'))
    expect(again.cancelReplay).toHaveBeenCalled()
    act(() => useRecorderStore.getState().setIsReplayingToBreakpoint(false))
  })

  const layout = ({
    recording = actions,
    onStop = vi.fn(),
    isReplaying = false
  } = {}): JSX.Element => (
    <RecordingLayout
      steps={null}
      recording={{ recordingUrl: null, preloadPath: null, ...recording }}
      onStop={onStop}
      isReplaying={isReplaying}
    />
  )

  describe('guide', () => {
    beforeEach(() => {
      localStorage.clear()
      useRecorderStore.setState({ guideOpen: false })
    })

    it('shows the card on the first recording and not on the second', () => {
      const first = render(layout())
      expect(screen.getByText('guide.step1')).toBeInTheDocument()
      fireEvent.click(screen.getByText('guide.gotIt'))
      expect(screen.queryByText('guide.step1')).not.toBeInTheDocument()
      first.unmount()
      render(layout())
      expect(screen.queryByText('guide.step1')).not.toBeInTheDocument()
    })

    it('keeps the step panel as the flexible part of its column', () => {
      render(layout())
      const steps = screen.getByTestId('recording-steps')
      expect(steps.className).toContain('flex-1')
      expect(steps.className).toContain('min-h-0')
      expect(steps.parentElement!.className).toContain('flex-col')
    })

    it('does not show for a re-pick or while replaying to a breakpoint', () => {
      act(() => useRecorderStore.getState().setRecordingTarget({ kind: 'pick', stepId: 'a' }))
      const { unmount } = render(layout())
      expect(screen.queryByText('guide.step1')).not.toBeInTheDocument()
      act(() => useRecorderStore.getState().setRecordingTarget(null))
      expect(screen.getByText('guide.step1')).toBeInTheDocument()
      act(() => useRecorderStore.getState().setIsReplayingToBreakpoint(true))
      expect(screen.queryByText('guide.step1')).not.toBeInTheDocument()
      act(() => useRecorderStore.getState().setIsReplayingToBreakpoint(false))
      unmount()
    })

    it('Show guide reopens it', () => {
      localStorage.setItem('recorderGuideSeen', '1')
      render(layout())
      expect(screen.queryByText('guide.step1')).not.toBeInTheDocument()
      act(() => useRecorderStore.getState().setGuideOpen(true))
      expect(screen.getByText('guide.step1')).toBeInTheDocument()
    })
  })
})
