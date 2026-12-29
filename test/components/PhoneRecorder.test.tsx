import { act, fireEvent, render, screen } from '@testing-library/react'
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

/** The picture is shown at half its size */
const picture = (): HTMLElement => {
  const shown = screen.getByTestId('phone-screen')
  shown.getBoundingClientRect = (): DOMRect =>
    ({ left: 10, top: 20, width: 200, height: 400 }) as DOMRect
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
  Object.assign(window, {
    api: {
      actOnPhone,
      setActiveProject: async () => ({ success: true }),
      readDirectory: async () => []
    }
  })
  useMobileStore.setState({ screen: phone, preparing: null })
  useRecorderStore.setState({
    isRecording: true,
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

describe('PhoneRecorder', () => {
  it('sends a click in the units of the phone, with the picture it was made on', async () => {
    render(<PhoneRecorder onCancel={vi.fn()} />)
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledWith(3, { kind: 'tap', x: 100, y: 200 })
  })

  it('makes a swipe of a drag', async () => {
    render(<PhoneRecorder onCancel={vi.fn()} />)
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
    render(<PhoneRecorder onCancel={vi.fn()} />)
    const shown = picture()
    for (let i = 0; i < 3; i++) fireEvent.wheel(shown, { clientX: 110, clientY: 220, deltaY: 30 })
    await act(async () => vi.advanceTimersByTime(200))
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    expect(actOnPhone).toHaveBeenCalledWith(
      3,
      expect.objectContaining({ kind: 'swipe', fromY: 400, toY: 310 })
    )
  })

  it('takes nothing while the phone is working, and says so', async () => {
    let finish: (value: object) => void = () => undefined
    actOnPhone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<PhoneRecorder onCancel={vi.fn()} />)
    await press([60, 120])
    expect(screen.getByText('phoneRecorder.busy')).toBeInTheDocument()
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    await act(async () => finish({ hint: 'webView' }))
    expect(screen.getByText('phoneRecorder.hint.webView')).toBeInTheDocument()
  })

  it('stays busy until the picture of the new screen is there', async () => {
    actOnPhone.mockResolvedValue({ revision: 4 })
    render(<PhoneRecorder onCancel={vi.fn()} />)
    await press([60, 120])
    await press([60, 120])
    expect(actOnPhone).toHaveBeenCalledTimes(1)
    act(() => useMobileStore.setState({ screen: { ...phone, revision: 4 } }))
    await press([60, 120])
    expect(actOnPhone).toHaveBeenLastCalledWith(4, expect.anything())
  })

  it('outlines what a click would be for', () => {
    render(<PhoneRecorder onCancel={vi.fn()} />)
    fireEvent.pointerMove(picture(), { clientX: 20, clientY: 30 })
    expect(screen.getByTestId('phone-outline')).toHaveStyle({ width: '25%', height: '6.25%' })
    fireEvent.pointerMove(picture(), { clientX: 200, clientY: 400 })
    expect(screen.queryByTestId('phone-outline')).not.toBeInTheDocument()
  })

  it('offers typing for a field, hides a password, and forgets it with the next screen', async () => {
    actOnPhone.mockResolvedValue({ field: { name: 'Password', secret: true } })
    render(<PhoneRecorder onCancel={vi.fn()} />)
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
    const { unmount } = render(<PhoneRecorder onCancel={vi.fn()} />)
    expect(screen.queryByText('phoneRecorder.back')).not.toBeInTheDocument()
    unmount()
    useMobileStore.setState({ screen: { ...phone, os: 'android' } })
    render(<PhoneRecorder onCancel={vi.fn()} />)
    expect(screen.getByText('phoneRecorder.back')).toBeInTheDocument()
  })

  it('shows how far getting the phone ready is, and lets the user stop it', () => {
    useMobileStore.setState({ screen: null, preparing: { step: 'openingApp', device: '' } })
    useRecorderStore.setState({ isRecording: false })
    const onCancel = vi.fn()
    render(<PhoneRecorder onCancel={onCancel} />)
    expect(screen.getByText('mobileRun.step.openingApp')).toBeInTheDocument()
    fireEvent.click(screen.getByText('run.cancel'))
    expect(onCancel).toHaveBeenCalled()
  })

  it('says that the steps are kept when the session ended', () => {
    useMobileStore.setState({ screen: null })
    render(<PhoneRecorder onCancel={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('phoneRecorder.ended')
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
