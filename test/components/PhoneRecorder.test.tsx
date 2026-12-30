import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PhoneRecorder from '@components/PhoneRecorder'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useMobileStore, type RecordingProblem } from '@foundation/Stores/mobileStore'
import { MemoryRouter } from 'react-router'
import PhoneNotReady from '@components/PhoneRecorder/NotReady'
import useProjectStore from '@foundation/Stores/projectStore'
import type { MobileScreen, ScreenElement } from '@shared/types/mobileScreen'

vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string) => string } => ({ t: (key: string): string => key })
}))

const element = (x: number, y: number, tappable: boolean): ScreenElement => ({
  rect: { x, y, width: 100, height: 50 },
  visible: true,
  tappable,
  hasText: !tappable
})
const phone: MobileScreen = {
  revision: 3,
  os: 'ios',
  width: 400,
  height: 800,
  image: 'data:image/png;base64,AA==',
  elements: [element(0, 0, true), element(0, 0, false)]
}
const actOnPhone = vi.fn()
const getDeviceSettings = vi.fn()
const saveDeviceSettings = vi.fn()
const props = { onCancel: vi.fn(), onStop: vi.fn(), onRecordAgain: vi.fn() }

/** The picture is shown at half its size */
const picture = (top = 20): HTMLElement => {
  const shown = screen.getByTestId('phone-screen')
  shown.getBoundingClientRect = (): DOMRect =>
    ({ left: 10, top, right: 210, bottom: top + 400, width: 200, height: 400 }) as DOMRect
  return shown
}
const press = async (from: [number, number], to = from): Promise<void> => {
  const at = ([x, y]: [number, number]): object => ({ clientX: x, clientY: y, button: 0 })
  await act(async () => {
    fireEvent.pointerDown(picture(), at(from))
    fireEvent.pointerUp(picture(), at(to))
  })
}

beforeEach(() => {
  // jsdom has no pointer events; without this they arrive without a place
  vi.stubGlobal('PointerEvent', MouseEvent)
  actOnPhone.mockReset().mockResolvedValue({})
  getDeviceSettings.mockReset().mockResolvedValue({ platform: 'ios', runOn: 'ios' })
  saveDeviceSettings.mockReset().mockResolvedValue({ ok: true })
  Object.assign(window, {
    api: {
      actOnPhone,
      getDeviceSettings,
      saveDeviceSettings,
      setActiveProject: async () => ({ success: true }),
      readDirectory: async () => []
    }
  })
  useMobileStore.setState({ screen: phone, preparing: null })
  useRecorderStore.setState({
    isRecording: true,
    isReplayingToBreakpoint: false,
    assertPicking: false,
    recordingTarget: { kind: 'draft' },
    activeTest: null
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  useMobileStore.setState({ screen: null })
  useRecorderStore.setState({ isRecording: false, recordingTarget: null })
})

describe("the app's own messages", () => {
  const closes = { platform: 'ios', runOn: 'ios', closesMessages: true }
  const show = async (shown = phone): Promise<void> => {
    // Another project's screen went when this one was opened
    act(() => useMobileStore.setState({ screen: shown }))
    render(<PhoneRecorder {...props} />)
    await act(async () => {})
  }
  const keep = (): Promise<void> =>
    act(async () => void fireEvent.click(screen.getByText('phoneRecorder.messages.keep')))
  beforeEach(() => useProjectStore.setState({ projectPath: '/p' }))
  afterEach(() => useProjectStore.setState({ projectPath: null }))

  it('says that the project closes them, and changes that only after a click', async () => {
    getDeviceSettings.mockResolvedValue(closes)
    await show()
    expect(screen.getByText('phoneRecorder.messages.closes')).toBeInTheDocument()
    expect(saveDeviceSettings).not.toHaveBeenCalled()
    await keep()
    expect(saveDeviceSettings).toHaveBeenCalledWith('/p', { keepsMessages: true })
    expect(screen.getByText('phoneRecorder.messages.kept')).toBeInTheDocument()
    expect(screen.queryByText('phoneRecorder.messages.keep')).toBeNull()
  })

  it('can be tried again when that failed', async () => {
    getDeviceSettings.mockResolvedValue(closes)
    saveDeviceSettings.mockResolvedValueOnce({ error: 'x' })
    await show()
    await keep()
    expect(screen.getByText('phoneRecorder.messages.failed')).toBeInTheDocument()
    await keep()
    expect(screen.getByText('phoneRecorder.messages.kept')).toBeInTheDocument()
  })

  it('says nothing for a project that leaves them open, or on Android', async () => {
    await show()
    expect(screen.queryByText('phoneRecorder.messages.closes')).toBeNull()
    cleanup()
    getDeviceSettings.mockResolvedValue(closes)
    await show({ ...phone, os: 'android' })
    expect(screen.queryByText('phoneRecorder.messages.closes')).toBeNull()
  })
})

describe('PhoneRecorder', () => {
  it('says that the first time takes longer only until the app was open once', () => {
    localStorage.clear()
    useProjectStore.setState({ projectPath: '/p' })
    const waiting = { screen: null, preparing: { step: 'openingApp', device: '' } } as const
    useMobileStore.setState(waiting)
    useRecorderStore.setState({ isRecording: false })
    render(<PhoneRecorder {...props} />)
    expect(screen.getByText('mobileRun.firstTime')).toBeInTheDocument()
    act(() => useMobileStore.setState({ screen: phone }))
    act(() => useMobileStore.setState(waiting))
    expect(screen.queryByText('mobileRun.firstTime')).toBeNull()
    localStorage.clear()
    useProjectStore.setState({ projectPath: null })
  })

  it('sends a click in the units of the phone, with the picture it was made on', async () => {
    render(<PhoneRecorder {...props} />)
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledWith(3, { kind: 'tap', x: 100, y: 200 })
  })

  it('makes a swipe of a drag', async () => {
    render(<PhoneRecorder {...props} />)
    await press([110, 320], [110, 120])
    expect(actOnPhone).toHaveBeenCalledWith(3, {
      kind: 'swipe',
      fromX: 200,
      fromY: 600,
      toX: 200,
      toY: 200
    })
  })

  it('makes one swipe of a turn of the wheel, with the finger going the other way', async () => {
    vi.useFakeTimers()
    render(<PhoneRecorder {...props} />)
    const shown = picture()
    fireEvent.pointerMove(shown, { clientX: 110, clientY: 220 })
    for (let i = 0; i < 3; i++) fireEvent.wheel(shown, { clientX: 110, clientY: 220, deltaY: 30 })
    await act(async () => vi.advanceTimersByTime(200))
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    expect(actOnPhone).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ kind: 'swipe', fromY: 400, toY: 310 })
    )
  })

  describe('the wheel in a small window, where the page scrolls too', () => {
    const wait = (ms: number): Promise<void> =>
      act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    const at = (clientY: number): object => ({ clientX: 110, clientY })
    const move = (clientY: number): boolean => fireEvent.pointerMove(document.body, at(clientY))
    const turn = (clientY: number, on = picture(311)): boolean =>
      fireEvent.wheel(on, { ...at(clientY), deltaY: 120 })
    const picture311 = (): DOMRect =>
      ({ left: 10, top: 311, right: 210, bottom: 711, width: 200, height: 400 }) as DOMRect
    const swipes = (): number => actOnPhone.mock.calls.length
    beforeEach(() => {
      vi.useFakeTimers()
      render(<PhoneRecorder {...props} />)
      picture(430)
    })

    it('stays with the page when the picture has slid under the pointer already', async () => {
      move(400)
      // Chromium scrolls first, then says so, and says that the pointer moved though it didn't
      turn(400)
      move(400)
      for (const pause of [16, 200, 900]) {
        await wait(pause)
        turn(400)
      }
      await wait(200)
      expect(swipes()).toBe(0)
      // After a rest it is about the picture
      await wait(1000)
      turn(400)
      await wait(200)
      expect(swipes()).toBe(1)
    })

    it('is about the picture as soon as the pointer moves there', async () => {
      move(400)
      turn(400)
      await wait(16)
      move(410)
      turn(410)
      await wait(300)
      // Still the same turn of a trackpad
      expect(swipes()).toBe(0)
      move(420)
      turn(420)
      await wait(200)
      expect(swipes()).toBe(1)
    })

    it('does nothing when the picture came to a resting pointer, until that moves or clicks', async () => {
      move(400)
      await wait(5000)
      turn(400)
      await wait(200)
      expect(swipes()).toBe(0)
      fireEvent.pointerDown(picture(311), { ...at(400), button: 1 })
      await wait(1000)
      turn(400)
      await wait(200)
      expect(swipes()).toBe(1)
    })

    it('is about the picture once the pointer went there and rests, a little after scrolling', async () => {
      move(200)
      turn(200, document.body)
      await wait(400)
      picture(311)
      move(400)
      await wait(1000)
      turn(400)
      await wait(200)
      expect(swipes()).toBe(1)
    })

    it('stays with the page once the pointer left the picture and rests, a little after scrolling', async () => {
      picture(311)
      move(400)
      turn(400)
      await wait(400)
      expect(swipes()).toBe(1)
      move(300)
      await wait(1000)
      // The page went on, and the picture is under it by now
      turn(300, picture(200))
      await wait(200)
      expect(swipes()).toBe(1)
    })

    it('is about a picture that appears under a resting pointer', async () => {
      act(() => useMobileStore.setState({ screen: null, preparing: null }))
      move(400)
      const box = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(picture311())
      act(() => useRecorderStore.setState({ isRecording: false }))
      act(() => useMobileStore.setState({ screen: phone }))
      box.mockRestore()
      for (let notch = 0; notch < 2; notch++) {
        turn(400)
        await wait(800)
      }
      expect(swipes()).toBe(2)
    })

    it('stays with the page when the pointer left the picture', async () => {
      picture(311)
      move(400)
      move(200)
      picture(100)
      turn(200, picture(100))
      await wait(200)
      expect(swipes()).toBe(0)
    })
  })

  it('takes nothing while the phone is working, and says so', async () => {
    let finish: (value: object) => void = () => undefined
    actOnPhone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<PhoneRecorder {...props} />)
    await press([60, 120])
    expect(screen.getByText('phoneRecorder.busy')).toBeInTheDocument()
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    await act(async () => finish({ hint: 'webView' }))
    expect(screen.getByText('phoneRecorder.hint.webView')).toBeInTheDocument()
  })

  it('stays busy until the picture of the new screen is there', async () => {
    actOnPhone.mockResolvedValue({ revision: 4 })
    render(<PhoneRecorder {...props} />)
    await press([60, 120])
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    act(() => useMobileStore.setState({ screen: { ...phone, revision: 4 } }))
    await press([60, 120])
    expect(actOnPhone).toHaveBeenLastCalledWith(4, expect.anything())
  })

  it('outlines what a click would be for', () => {
    render(<PhoneRecorder {...props} />)
    fireEvent.pointerMove(picture(), { clientX: 20, clientY: 30 })
    expect(screen.getByTestId('phone-outline')).toHaveStyle({ width: '25%', height: '6.25%' })
    fireEvent.pointerMove(picture(), { clientX: 200, clientY: 400 })
    expect(screen.queryByTestId('phone-outline')).not.toBeInTheDocument()
  })

  it('outlines and clicks the same place on a phone on its side', async () => {
    const plus = { ...element(0, 0, true), rect: { x: 1292, y: 368, width: 104, height: 104 } }
    const onItsSide = { ...phone, os: 'android' as const, width: 2400, height: 1080 }
    useMobileStore.setState({ screen: { ...onItsSide, elements: [plus] } })
    render(<PhoneRecorder {...props} />)
    const shown = screen.getByTestId('phone-screen')
    shown.getBoundingClientRect = (): DOMRect =>
      ({ left: 0, top: 0, width: 800, height: 360 }) as DOMRect
    fireEvent.pointerMove(shown, { clientX: 448, clientY: 140 })
    const outline = screen.getByTestId('phone-outline').style
    expect(parseFloat(outline.left)).toBeCloseTo((1292 / 2400) * 100)
    expect(parseFloat(outline.top)).toBeCloseTo((368 / 1080) * 100)
    await act(async () => {
      fireEvent.pointerDown(shown, { clientX: 448, clientY: 140, button: 0 })
      fireEvent.pointerUp(shown, { clientX: 448, clientY: 140, button: 0 })
    })
    expect(actOnPhone).toHaveBeenCalledWith(3, {
      kind: 'tap',
      x: expect.closeTo(1344),
      y: expect.closeTo(420)
    })
  })

  it('offers typing for a field, hides a password, and forgets it with the next screen', async () => {
    actOnPhone.mockResolvedValue({ field: { name: 'Password', secret: true } })
    render(<PhoneRecorder {...props} />)
    await press([60, 120])
    const input = screen.getByLabelText('phoneRecorder.typeInto')
    expect(input).toHaveAttribute('type', 'password')
    fireEvent.change(input, { target: { value: 'canary' } })
    actOnPhone.mockResolvedValue({})
    await act(async () => fireEvent.submit(input.closest('form')!))
    expect(actOnPhone).toHaveBeenLastCalledWith(3, { kind: 'type', text: 'canary' })
    act(() => useMobileStore.setState({ screen: { ...phone, revision: 4 } }))
    expect(screen.queryByTestId('phone-typing')).not.toBeInTheDocument()
  })

  it('has a Back button on Android only', () => {
    const { unmount } = render(<PhoneRecorder {...props} />)
    expect(screen.queryByText('phoneRecorder.back')).not.toBeInTheDocument()
    unmount()
    useMobileStore.setState({ screen: { ...phone, os: 'android' } })
    render(<PhoneRecorder {...props} />)
    expect(screen.getByText('phoneRecorder.back')).toBeInTheDocument()
  })

  it('shows how far getting the phone ready is, and lets the user stop it', () => {
    useMobileStore.setState({ screen: null, preparing: { step: 'openingApp', device: '' } })
    useRecorderStore.setState({ isRecording: false })
    const onCancel = vi.fn()
    render(<PhoneRecorder {...props} onCancel={onCancel} />)
    expect(screen.getByText('mobileRun.step.openingApp')).toBeInTheDocument()
    fireEvent.click(screen.getByText('run.cancel'))
    expect(onCancel).toHaveBeenCalled()
  })

  it('says that the steps are kept when the session ended', () => {
    useMobileStore.setState({ screen: null })
    const [onStop, onRecordAgain] = [vi.fn(), vi.fn()]
    render(<PhoneRecorder onCancel={vi.fn()} onStop={onStop} onRecordAgain={onRecordAgain} />)
    expect(screen.getByRole('alert')).toHaveTextContent('phoneRecorder.ended')
    fireEvent.click(screen.getByText('testPage.stop'))
    expect(onStop).toHaveBeenCalled()
    fireEvent.click(screen.getByText('phoneRecorder.recordAgain'))
    expect(onRecordAgain).toHaveBeenCalled()
  })

  it.each([
    ['another element for a step', { recordingTarget: { kind: 'pick', testId: 't', stepId: 's' } }],
    ['something to check', { assertPicking: true }]
  ])('does not speak of taps while it is for choosing %s', (_what, state) => {
    useRecorderStore.setState(state as object)
    render(<PhoneRecorder {...props} />)
    expect(screen.getByRole('status')).toHaveTextContent('phoneRecorder.hint.pick')
  })

  it('says nothing of the last recording once it records again', async () => {
    actOnPhone.mockImplementation(async () => {
      useMobileStore.setState({ screen: null })
      return { hint: 'ended', revision: 7 }
    })
    render(<PhoneRecorder {...props} />)
    await press([20, 30])
    expect(screen.getByRole('alert')).toHaveTextContent('phoneRecorder.ended')
    act(() => useMobileStore.setState({ screen: { ...phone, revision: 1 } }))
    expect(screen.getByRole('status')).toHaveTextContent('phoneRecorder.hint.none')
  })

  it('shows how far it is while it is opened again', () => {
    useMobileStore.setState({ screen: null, preparing: { step: 'openingApp', device: '' } })
    useRecorderStore.setState({ isReplayingToBreakpoint: true })
    render(<PhoneRecorder {...props} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('mobileRun.step.openingApp')).toBeInTheDocument()
  })
})

describe('why a recording did not start', () => {
  const show = (recordingProblem: RecordingProblem): void => {
    useProjectStore.setState({ projectPath: '/p' })
    useRecorderStore.setState({ isRecording: false, recordingTarget: null })
    useMobileStore.setState({ recordingProblem })
    render(
      <MemoryRouter>
        <PhoneNotReady />
      </MemoryRouter>
    )
  }
  afterEach(() => useMobileStore.setState({ recordingProblem: null }))
  const button = (name: string): HTMLElement | null => screen.queryByRole('button', { name })

  it('stays, with a way to try again and to the settings', () => {
    const retry = vi.fn()
    show({ error: 'noPlatform', retry })
    expect(screen.getByText('phoneRecorder.notStarted.noPlatform')).toBeInTheDocument()
    expect(button('mobileRun.openDeviceSettings')).toBeInTheDocument()
    fireEvent.click(button('mobileRun.tryAgain')!)
    expect(retry).toHaveBeenCalledTimes(1)
    act(() => useRecorderStore.setState({ recordingTarget: { kind: 'test' } }))
    expect(button('mobileRun.tryAgain')).toBeDisabled()
    fireEvent.click(button('common.close')!)
    expect(screen.queryByTestId('phone-not-ready')).not.toBeInTheDocument()
  })

  it('offers only what helps', () => {
    show({ error: 'running' })
    expect(button('mobileRun.openDeviceSettings')).not.toBeInTheDocument()
    expect(button('mobileRun.tryAgain')).not.toBeInTheDocument()
  })
})
