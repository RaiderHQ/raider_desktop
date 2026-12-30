import { act, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PhoneRecorder from '@components/PhoneRecorder'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import useProjectStore from '@foundation/Stores/projectStore'
import type { InspectAnswer, InspectedElement, InspectOption, TreeRow } from '@shared/types/inspect'
import type { MobileScreen, ScreenElement } from '@shared/types/mobileScreen'
import type { ShownText } from '@shared/foundText'

vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string, values?: object) => string } => ({
    t: (key: string, values?: object): string =>
      key.replace('phoneRecorder.inspect.', '') + (values ? ` ${JSON.stringify(values)}` : '')
  })
}))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('react-hot-toast', () => ({ default: toasts }))

const shown = (text: string): ShownText => text as ShownText
const element = (y: number, visible = true): ScreenElement => ({
  rect: { x: 0, y, width: 100, height: 50 },
  visible,
  tappable: true,
  hasText: true
})
const phone: MobileScreen = {
  revision: 3,
  os: 'android',
  width: 400,
  height: 800,
  image: 'data:image/png;base64,AA==',
  elements: [element(0), element(100), element(200), element(900, false)]
}
const option = (
  way: InspectOption['way'],
  rating: InspectOption['rating'],
  what: InspectOption['finds']['what'] = 'only',
  count = 1
): InspectOption => ({ way, rating, value: shown(`by ${way}`), finds: { what, count } })
const login: InspectedElement = {
  revision: 3,
  element: 1,
  kind: 'button',
  name: shown('Login'),
  text: shown('Log in'),
  enabled: true,
  visible: true,
  field: false,
  hasAround: true,
  tapsAround: false,
  webView: false,
  options: [
    option('id', 'reliable'),
    option('spoken', 'mayChange'),
    option('text', 'mayChange', 'others', 2),
    option('place', 'fragile')
  ],
  chosen: 0
}

const api = {
  actOnPhone: vi.fn(),
  inspectPhoneElement: vi.fn(),
  provePhoneOption: vi.fn(),
  searchPhoneElements: vi.fn(),
  getPhoneTree: vi.fn(),
  getPhoneAttributes: vi.fn(),
  setPickMode: vi.fn(),
  getDeviceSettings: vi.fn(),
  saveDeviceSettings: vi.fn(),
  setActiveProject: vi.fn(),
  readDirectory: vi.fn()
}
const props = { onCancel: vi.fn(), onStop: vi.fn(), onRecordAgain: vi.fn() }

/** Does it, and lets every answer and what that leads to arrive */
const doing = (work: () => unknown): Promise<void> =>
  act(async () => {
    work()
    for (let i = 0; i < 20; i++) await Promise.resolve()
  })

const picture = (): HTMLElement => {
  const found = screen.getByTestId('phone-screen')
  found.getBoundingClientRect = (): DOMRect =>
    ({ left: 0, top: 0, right: 200, bottom: 400, width: 200, height: 400 }) as DOMRect
  return found
}
const press = async (from: [number, number], to = from): Promise<void> => {
  const at = ([x, y]: [number, number]): object => ({ clientX: x, clientY: y, button: 0 })
  await doing(() => {
    fireEvent.pointerDown(picture(), at(from))
    fireEvent.pointerUp(picture(), at(to))
  })
}
const clickOn = async (name: string | RegExp): Promise<void> => {
  await doing(() => fireEvent.click(screen.getByRole('button', { name })))
}
const turnOn = async (): Promise<void> => {
  await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'on' })))
}
const options = (): HTMLElement[] => screen.getAllByTestId('inspect-option')
const chosen = (): number =>
  options().findIndex((row) => within(row).getByRole<HTMLInputElement>('radio').checked)
const show = async (change: Partial<MobileScreen>): Promise<void> => {
  await act(async () => useMobileStore.setState({ screen: { ...phone, ...change } }))
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('PointerEvent', MouseEvent)
  for (const mock of Object.values(api)) mock.mockReset()
  api.actOnPhone.mockResolvedValue({})
  api.inspectPhoneElement.mockResolvedValue(login)
  api.provePhoneOption.mockResolvedValue({ what: 'only', count: 1 })
  api.searchPhoneElements.mockResolvedValue([])
  api.getPhoneTree.mockResolvedValue([])
  api.getPhoneAttributes.mockResolvedValue([])
  api.setActiveProject.mockResolvedValue({ success: true })
  api.readDirectory.mockResolvedValue([])
  api.setPickMode.mockResolvedValue({ success: true })
  toasts.success.mockReset()
  Object.assign(window, { api })
  useMobileStore.setState({ screen: phone, preparing: null })
  useRecorderStore.setState({
    isRecording: true,
    isReplayingToBreakpoint: false,
    assertPicking: false,
    recordingTarget: { kind: 'draft' },
    pickingStep: null,
    activeTest: null
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  useMobileStore.setState({ screen: null })
  useRecorderStore.setState({ isRecording: false, recordingTarget: null, assertPicking: false })
})

describe('the switch', () => {
  it('starts on using the app, and says clearly when it is on Inspect', async () => {
    render(<PhoneRecorder {...props} />)
    expect(screen.getByRole('radio', { name: 'useApp' })).toBeChecked()
    expect(screen.queryByTestId('inspect-frame')).toBeNull()
    await turnOn()
    expect(screen.getByTestId('inspect-frame')).toHaveTextContent('frame')
    expect(picture()).toHaveClass('cursor-crosshair')
    expect(screen.getByRole('button', { name: 'phoneRecorder.back' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'phoneRecorder.refresh' })).toBeEnabled()
  })

  it('lets nothing through to the phone: no click, drag or turn of the wheel', async () => {
    vi.useFakeTimers()
    render(<PhoneRecorder {...props} />)
    fireEvent.pointerMove(picture(), { clientX: 50, clientY: 50 })
    // Turned right before the switch, and not a swipe yet
    fireEvent.wheel(picture(), { clientX: 50, clientY: 50, deltaY: 90 })
    await turnOn()
    await press([20, 60])
    await press([20, 60], [20, 300])
    fireEvent.wheel(picture(), { clientX: 50, clientY: 50, deltaY: 90 })
    await act(async () => vi.advanceTimersByTime(1000))
    expect(api.actOnPhone).not.toHaveBeenCalled()
    expect(api.inspectPhoneElement).toHaveBeenCalledTimes(1)
    expect(api.inspectPhoneElement).toHaveBeenCalledWith(3, { x: 40, y: 120 })
  })

  it("outlines nothing under the pointer on the phone's keyboard", async () => {
    const key = { ...element(100), keyboard: true }
    useMobileStore.setState({ screen: { ...phone, elements: [element(0), element(100), key] } })
    render(<PhoneRecorder {...props} />)
    await turnOn()
    const isOutlined = (clientY: number): boolean => {
      fireEvent.pointerMove(picture(), { clientX: 20, clientY })
      return screen.queryByTestId('phone-outline') !== null
    }
    expect([isOutlined(10), isOutlined(60)]).toEqual([true, false])
  })

  it('swipes with no turn of the wheel that began in Inspect, and with the next one', async () => {
    vi.useFakeTimers()
    render(<PhoneRecorder {...props} />)
    await turnOn()
    const turn = (): boolean => fireEvent.wheel(picture(), { clientX: 50, clientY: 50, deltaY: 90 })
    const wait = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms))
    fireEvent.pointerMove(picture(), { clientX: 50, clientY: 50 })
    turn()
    await wait(16)
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'useApp' })))
    turn()
    await wait(16)
    turn()
    await wait(1200)
    expect(api.actOnPhone).not.toHaveBeenCalled()
    turn()
    await wait(300)
    expect(api.actOnPhone).toHaveBeenCalledTimes(1)
    expect(api.actOnPhone.mock.lastCall![1]).toMatchObject({ kind: 'swipe' })
  })

  it('forgets what was selected when it is turned off', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    expect(screen.getByTestId('inspect-outline')).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'useApp' })))
    expect(screen.queryByTestId('inspect-outline')).toBeNull()
    await turnOn()
    expect(screen.getByText('nothingSelected')).toBeInTheDocument()
    await press([20, 60])
    expect(api.actOnPhone).not.toHaveBeenCalled()
  })

  it('goes back when something to check is picked, and ends that when it is turned on', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    act(() => useRecorderStore.setState({ assertPicking: true }))
    expect(screen.getByRole('radio', { name: 'useApp' })).toBeChecked()
    await turnOn()
    expect(api.setPickMode).toHaveBeenCalledWith(false)
    expect(screen.getByRole('radio', { name: 'on' })).toBeChecked()
  })
})

describe('the selected element', () => {
  const open = async (answer: InspectAnswer = login): Promise<void> => {
    api.inspectPhoneElement.mockImplementation(async () => ({ ...answer }))
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
  }

  it('says what it is, and asks the phone about the chosen option only', async () => {
    await open()
    const panel = within(screen.getByTestId('inspect-panel'))
    expect(panel.getByRole('heading')).toHaveTextContent('Login')
    expect(panel.getByTestId('inspect-about')).toHaveTextContent(
      'kind.button · enabled · text {"text":"Log in"}'
    )
    expect(api.provePhoneOption.mock.calls).toEqual([[3, 1, 0]])
    expect(chosen()).toBe(0)
    expect(options()[0]).toHaveTextContent('asked')
    expect(options()[1]).toHaveTextContent('notAsked')
    expect(options()[2]).toHaveTextContent('rating.cannot')
    expect(within(options()[2]).getByRole('radio')).toBeDisabled()
  })

  it('leaves out what can be neither on nor off, and says what is hidden', async () => {
    await open({ ...login, enabled: null, text: null, name: null })
    expect(screen.getByRole('heading')).toHaveTextContent('hidden')
    expect(screen.getByTestId('inspect-about').textContent).toBe('kind.button · hidden')
  })

  it('goes further in with a click on the same spot, and out with the button', async () => {
    await open()
    await press([22, 61])
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(3, { x: 44, y: 122, after: 1 })
    await press([100, 300])
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(3, { x: 200, y: 600 })
    await clickOn('around')
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(3, { around: 1 })
  })

  it('goes on to the next option when the phone says the first is no good', async () => {
    api.provePhoneOption.mockResolvedValueOnce({ what: 'others', count: 2 })
    await open()
    expect(chosen()).toBe(1)
    expect(api.provePhoneOption.mock.calls.map(([, , option]) => option)).toEqual([0, 1])
    expect(options()[0]).toHaveTextContent('rating.cannot')
    await clickOn('tap')
    expect(api.actOnPhone).toHaveBeenCalledWith(3, {
      kind: 'use',
      element: 1,
      option: 1,
      purpose: 'tap'
    })
  })

  it('offers nothing when none is left', async () => {
    api.provePhoneOption.mockResolvedValue({ what: 'none', count: 0 })
    await open()
    expect(screen.getByRole('alert')).toHaveTextContent('noneLeft')
    for (const name of ['tap', 'check', 'copy'])
      expect(screen.getByRole('button', { name })).toBeDisabled()
  })

  it('keeps the option that the user chose, also when it does not work', async () => {
    await open()
    api.provePhoneOption.mockResolvedValue({ what: 'others', count: 4 })
    await act(async () => fireEvent.click(within(options()[1]).getByRole('radio')))
    expect(chosen()).toBe(1)
    expect(options()[1]).toHaveTextContent('finds.others {"count":4}')
    expect(screen.getByRole('button', { name: 'tap' })).toBeDisabled()
  })

  it('asks about all of them on request, one after the other', async () => {
    await open()
    await clickOn('askAll')
    expect(api.provePhoneOption.mock.calls.map(([, , option]) => option)).toEqual([0, 1, 2, 3])
    // The phone has the last word
    expect(within(options()[2]).getByRole('radio')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'askAll' })).toBeDisabled()
  })

  it('does not ask again and again when the phone is busy', async () => {
    api.provePhoneOption.mockResolvedValue(null)
    await open()
    expect(api.provePhoneOption).toHaveBeenCalledTimes(1)
    expect(options()[0]).toHaveTextContent('notAsked')
    api.provePhoneOption.mockResolvedValue({ what: 'only', count: 1 })
    let finish: (value: object) => void = () => undefined
    api.actOnPhone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await clickOn('phoneRecorder.refresh')
    expect(api.provePhoneOption).toHaveBeenCalledTimes(1)
    await doing(() => finish({}))
    expect(api.provePhoneOption).toHaveBeenCalledTimes(2)
  })

  it('drops an answer about an element that is not selected any more', async () => {
    let answer: (value: object) => void = () => undefined
    api.provePhoneOption.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await open()
    const other = { ...login, element: 2, name: shown('Other') }
    api.inspectPhoneElement.mockResolvedValue(other)
    await press([20, 110])
    await act(async () => answer({ what: 'none', count: 0 }))
    expect(screen.getByRole('heading')).toHaveTextContent('Other')
    expect(options()[0]).toHaveTextContent('finds.only')
  })

  it('drops an answer to an earlier click', async () => {
    let answer: (value: object) => void = () => undefined
    render(<PhoneRecorder {...props} />)
    await turnOn()
    api.inspectPhoneElement.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await press([20, 60])
    api.inspectPhoneElement.mockResolvedValue({ ...login, element: 2, name: shown('Other') })
    await press([20, 110])
    await doing(() => answer(login))
    expect(screen.getByRole('heading')).toHaveTextContent('Other')
  })

  it('takes one that comes before the chosen one too, before it says that none is left', async () => {
    await open({ ...login, chosen: 3 })
    expect(chosen()).toBe(3)
    api.provePhoneOption.mockImplementation(async (_revision, _element, option) =>
      option === 0 ? { what: 'only', count: 1 } : { what: 'none', count: 0 }
    )
    await press([20, 110])
    expect(chosen()).toBe(0)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks the phone about what the tree says no to, before it says that none is left', async () => {
    api.provePhoneOption.mockImplementation(async (_revision, _element, option) =>
      option === 2 ? { what: 'only', count: 1 } : { what: 'none', count: 0 }
    )
    await open()
    expect(chosen()).toBe(2)
    expect(api.provePhoneOption.mock.calls.map(([, , option]) => option)).toEqual([0, 1, 3, 2])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    [true, 1],
    [undefined, 0]
  ])('keeps what the user chose on the next screen when main did: %s', async (kept, stays) => {
    await open()
    await act(async () => fireEvent.click(within(options()[1]).getByRole('radio')))
    api.provePhoneOption.mockImplementation(async (_revision, _element, option) =>
      option === 1 ? { what: 'others', count: 4 } : { what: 'only', count: 1 }
    )
    api.inspectPhoneElement.mockResolvedValue({ ...login, revision: 4, chosen: 1, kept })
    await doing(() => useMobileStore.setState({ screen: { ...phone, revision: 4 } }))
    expect(chosen()).toBe(stays)
  })

  it('stays the same while the phone is busy with it, wherever else one could be selected', async () => {
    vi.useFakeTimers()
    api.getPhoneTree.mockResolvedValue(
      Array.from({ length: 4 }, (_, i) => ({ depth: 0, type: 'View', name: `Row ${i}`, id: '' }))
    )
    await open()
    await clickOn('advanced')
    api.searchPhoneElements.mockResolvedValue([0, 2])
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'row' } })
    await act(async () => vi.advanceTimersByTime(300))
    let finish: (value: object) => void = () => undefined
    api.actOnPhone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await clickOn('tap')
    api.inspectPhoneElement.mockClear()
    fireEvent.click(screen.getAllByRole('treeitem')[2])
    fireEvent.keyDown(screen.getByRole('tree'), { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' })
    expect(screen.getByRole('button', { name: 'next' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'around' })).toBeDisabled()
    await press([20, 110])
    expect(api.inspectPhoneElement).not.toHaveBeenCalled()
    await doing(() => finish({}))
    await doing(() => fireEvent.click(screen.getAllByRole('treeitem')[2]))
    expect(api.inspectPhoneElement).toHaveBeenCalledWith(3, { element: 2 })
  })

  it('has nothing said of the last action once another one is selected', async () => {
    api.getPhoneTree.mockResolvedValue([{ depth: 0, type: 'View', name: 'Row', id: '' }])
    await open()
    await clickOn('advanced')
    api.actOnPhone.mockResolvedValue({ hint: 'buttonInMiddle' })
    const ways = [
      (): unknown => fireEvent.click(screen.getByRole('treeitem')),
      (): unknown => fireEvent.click(screen.getByRole('button', { name: 'around' }))
    ]
    for (const select of ways) {
      await clickOn('tap')
      expect(screen.getByText('phoneRecorder.hint.buttonInMiddle')).toBeInTheDocument()
      await doing(select)
      expect(screen.queryByText('phoneRecorder.hint.buttonInMiddle')).toBeNull()
    }
  })

  it('says what helps when only fragile ways find it', async () => {
    await open({ ...login, options: [option('place', 'fragile')] })
    expect(screen.getByText('onlyFragile')).toBeInTheDocument()
  })

  it('has nothing to choose in a web page, and says why', async () => {
    await open({ ...login, webView: true, options: [], chosen: -1 })
    expect(screen.getByText('webView')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'tap' })).toBeNull()
    expect(api.provePhoneOption).not.toHaveBeenCalled()
  })

  it('leads to the typing bar for a field', async () => {
    await open({ ...login, field: true, kind: 'field' })
    api.actOnPhone.mockResolvedValue({ field: { name: 'Email', secret: false } })
    await clickOn('type')
    const input = screen.getByLabelText(/typeInto/)
    fireEvent.change(input, { target: { value: 'bob' } })
    await doing(() => fireEvent.submit(input.closest('form')!))
    expect(api.actOnPhone).toHaveBeenLastCalledWith(3, { kind: 'type', text: 'bob' })
    // It belongs to that field only
    await press([20, 110])
    expect(screen.queryByTestId('phone-typing')).toBeNull()
  })

  it('copies the Ruby that main made', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await open()
    api.actOnPhone.mockResolvedValue({ ruby: "driver.find_element(id: 'a')" })
    await clickOn('copy')
    expect(writeText).toHaveBeenCalledWith("driver.find_element(id: 'a')")
    expect(toasts.success).toHaveBeenCalledWith('copied')
  })

  it('is looked for on the next screen, with the option that was chosen', async () => {
    await open()
    await act(async () => fireEvent.click(within(options()[3]).getByRole('radio')))
    api.inspectPhoneElement.mockResolvedValue({ ...login, revision: 4, element: 2, chosen: 3 })
    await show({ revision: 4 })
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(4, { again: 3 })
    expect(chosen()).toBe(3)
    expect(screen.getByTestId('inspect-outline')).toHaveStyle({ top: '25%' })
  })

  it('says when it is gone', async () => {
    await open()
    api.inspectPhoneElement.mockResolvedValue({ hint: 'gone' })
    await show({ revision: 4 })
    expect(screen.queryByTestId('inspect-outline')).toBeNull()
    expect(screen.getByText('phoneRecorder.hint.gone')).toBeInTheDocument()
  })

  it('says that it was tapped when that took it off the screen', async () => {
    await open()
    api.inspectPhoneElement.mockResolvedValue({ hint: 'gone' })
    api.actOnPhone.mockImplementation(async () => {
      useMobileStore.setState({ screen: { ...phone, revision: 4 } })
      return { revision: 4 }
    })
    await clickOn('tap')
    expect(screen.getByText('phoneRecorder.hint.tapped')).toBeInTheDocument()
    expect(screen.queryByText('phoneRecorder.hint.gone')).toBeNull()
    // Only for the tap: later it can be gone by itself
    api.inspectPhoneElement.mockResolvedValue({ ...login, revision: 4 })
    await press([20, 60])
    api.inspectPhoneElement.mockResolvedValue({ hint: 'gone' })
    await show({ revision: 5 })
    expect(screen.getByText('phoneRecorder.hint.gone')).toBeInTheDocument()
  })

  it('is said to be gone when the tap was refused', async () => {
    await open()
    api.inspectPhoneElement.mockResolvedValue({ hint: 'gone' })
    api.actOnPhone.mockImplementation(async () => {
      useMobileStore.setState({ screen: { ...phone, revision: 4 } })
      return { revision: 4, hint: 'changed' }
    })
    await clickOn('tap')
    expect(screen.getByText('phoneRecorder.hint.changed')).toBeInTheDocument()
    expect(screen.queryByText('phoneRecorder.hint.tapped')).toBeNull()
  })

  it('leads to what is around it when a tap is for that', async () => {
    await open({ ...login, kind: 'text', tapsAround: true, options: [option('place', 'fragile')] })
    expect(screen.getByText('tapsAround')).toBeInTheDocument()
    expect(screen.queryByText('onlyFragile')).toBeNull()
    expect(screen.getByRole('button', { name: 'tap' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'around' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'check' })).toBeEnabled()
  })

  it('says when the screen can not be read', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await show({ revision: 4, elements: [] })
    expect(screen.getByText('phoneRecorder.hint.unreadable')).toBeInTheDocument()
  })
})

describe('where it is shown', () => {
  const at = async (width: number): Promise<void> => {
    vi.stubGlobal('innerWidth', width)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
  }
  const isBelow = (): boolean =>
    screen.getByTestId('phone-body').contains(screen.getByRole('search'))

  it('is beside the picture in a wide window, and below it in a narrow one', async () => {
    await at(1200)
    expect(isBelow()).toBe(false)
    expect(screen.queryByTitle('showSelected')).toBeNull()
    act(() => {
      vi.stubGlobal('innerWidth', 900)
      fireEvent(window, new Event('resize'))
    })
    expect(isBelow()).toBe(true)
    const goThere = vi.fn()
    Element.prototype.scrollIntoView = goThere
    fireEvent.click(screen.getByTitle('showSelected'))
    expect(goThere).toHaveBeenCalled()
  })
})

describe('the keyboard focus', () => {
  /** As a browser does for a button that is disabled: jsdom leaves it the focus. Without events */
  const loseFocus = (): void => {
    const events = ['focusin', 'focusout']
    const stop = (e: Event): void => e.stopImmediatePropagation()
    const other = document.body.appendChild(document.createElement('input'))
    events.forEach((type) => window.addEventListener(type, stop, true))
    other.focus()
    other.remove()
    events.forEach((type) => window.removeEventListener(type, stop, true))
  }
  const start = async (): Promise<void> => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
  }
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  /** Uses the button with the keyboard while the phone takes its time, which ends in this */
  const useKeyOn = async (name: string, end: () => object): Promise<void> => {
    let finish = (): void => undefined
    api.actOnPhone.mockReturnValue(new Promise((resolve) => (finish = (): void => resolve(end()))))
    act(() => button(name).focus())
    await clickOn(name)
    expect(button(name)).toBeDisabled()
    loseFocus()
    expect(document.body).toHaveFocus()
    await doing(finish)
  }

  it.each(['tap', 'phoneRecorder.refresh'])('stays on %s', async (name) => {
    await start()
    await useKeyOn(name, () => ({}))
    expect(button(name)).toHaveFocus()
  })

  it('is on the same button again when the next screen has that element too', async () => {
    await start()
    let found: (value: object) => void = () => undefined
    api.inspectPhoneElement.mockReturnValue(new Promise((resolve) => (found = resolve)))
    await useKeyOn('tap', () => {
      useMobileStore.setState({ screen: { ...phone, revision: 4 } })
      return { revision: 4 }
    })
    expect(document.body).toHaveFocus()
    await doing(() => found({ ...login, revision: 4 }))
    expect(button('tap')).toHaveFocus()
  })

  it('goes to the panel when the button is gone', async () => {
    await start()
    api.inspectPhoneElement.mockResolvedValue({ hint: 'gone' })
    await useKeyOn('tap', () => {
      useMobileStore.setState({ screen: { ...phone, revision: 4 } })
      return { revision: 4 }
    })
    expect(screen.getByTestId('inspect-panel')).toHaveFocus()
  })

  it('goes to the panel once there is nothing left to check on the phone', async () => {
    await start()
    act(() => button('askAll').focus())
    await clickOn('askAll')
    expect(button('askAll')).toBeDisabled()
    expect(screen.getByTestId('inspect-panel')).toHaveFocus()
  })

  it('is left where the user puts it meanwhile, or takes it away', async () => {
    await start()
    let finish: (value: object) => void = () => undefined
    api.actOnPhone.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    act(() => button('tap').focus())
    await clickOn('tap')
    act(() => screen.getByRole('radio', { name: 'on' }).focus())
    await doing(() => finish({}))
    expect(screen.getByRole('radio', { name: 'on' })).toHaveFocus()
    act(() => screen.getByRole('radio', { name: 'on' }).blur())
    await show({ revision: 4 })
    expect(document.body).toHaveFocus()
  })
})

describe('the place in the panel', () => {
  const scrolled = (width: number): HTMLElement => {
    vi.stubGlobal('innerWidth', width)
    return screen.getByTestId('phone-column')
  }
  beforeEach(() => {
    vi.stubGlobal('innerWidth', 1200)
    api.getPhoneTree.mockResolvedValue([{ depth: 0, type: 'View', name: 'Row', id: '' }])
  })

  it('is the start for a new selection, and stays for the same one', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    const column = scrolled(1200)
    column.scrollTop = 80
    await clickOn('askAll')
    await show({ revision: 4 })
    expect(column.scrollTop).toBe(80)
    api.inspectPhoneElement.mockResolvedValue({ ...login, revision: 4 })
    await press([20, 110])
    expect(column.scrollTop).toBe(0)
    column.scrollTop = 80
    await clickOn('around')
    expect(column.scrollTop).toBe(0)
  })

  it('stays when the element is selected in the tree, which is further down', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    await clickOn('advanced')
    const column = scrolled(1200)
    column.scrollTop = 80
    await doing(() => fireEvent.click(screen.getByRole('treeitem')))
    expect(column.scrollTop).toBe(80)
  })

  it('shows the start of the panel in a narrow window only when that is out of view', async () => {
    vi.stubGlobal('innerWidth', 900)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    const column = scrolled(900)
    const goThere = vi.fn()
    column.scrollIntoView = goThere
    const top = (y: number): void => {
      column.getBoundingClientRect = (): DOMRect => ({ top: y }) as DOMRect
    }
    top(300)
    await press([20, 110])
    expect(goThere).not.toHaveBeenCalled()
    top(-50)
    await clickOn('around')
    expect(goThere).toHaveBeenCalledWith({ block: 'start' })
  })
})

describe("the note about the app's own messages", () => {
  beforeEach(() => {
    useProjectStore.setState({ projectPath: '/p' })
    useMobileStore.setState({ screen: { ...phone, os: 'ios' } })
    api.getDeviceSettings.mockResolvedValue({ closesMessages: true })
  })
  afterEach(() => useProjectStore.setState({ projectPath: null }))
  const note = (): HTMLElement | null => screen.queryByText('phoneRecorder.messages.closes')

  it.each([900, 1200])('does not scroll away in Inspect, %s wide', async (width) => {
    vi.stubGlobal('innerWidth', width)
    await doing(() => render(<PhoneRecorder {...props} />))
    expect(screen.getByTestId('phone-body')).toContainElement(note())
    await turnOn()
    await press([20, 60])
    expect(note()).toBeInTheDocument()
    expect(screen.getByTestId('phone-body')).not.toContainElement(note())
  })

  it('can be put away, for as long as the recording goes on', async () => {
    await doing(() => render(<PhoneRecorder {...props} />))
    await turnOn()
    await clickOn('phoneRecorder.messages.dismiss')
    expect(note()).toBeNull()
    expect(screen.getByTestId('inspect-panel')).toHaveFocus()
    await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'useApp' })))
    expect(note()).toBeNull()
    await act(async () => useMobileStore.setState({ screen: null }))
    await doing(() => useMobileStore.setState({ screen: { ...phone, os: 'ios' } }))
    expect(note()).toBeInTheDocument()
  })

  it('keeps what it said when Inspect is turned on', async () => {
    api.saveDeviceSettings.mockResolvedValue({})
    await doing(() => render(<PhoneRecorder {...props} />))
    await clickOn('phoneRecorder.messages.keep')
    await turnOn()
    expect(screen.getByText('phoneRecorder.messages.kept')).toBeInTheDocument()
    expect(api.getDeviceSettings).toHaveBeenCalledTimes(1)
  })
})

describe('a message in a narrow window', () => {
  it('leaves what has the keyboard uncovered', async () => {
    let changed = (): void => undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(onChange: () => void) {
          changed = onChange
        }
        observe = (): void => undefined
        disconnect = (): void => undefined
      }
    )
    vi.stubGlobal('innerWidth', 900)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    const body = screen.getByTestId('phone-body')
    const button = screen.getByRole('button', { name: 'copy' })
    const place = (at: HTMLElement, top: number, height: number): void => {
      at.getBoundingClientRect = (): DOMRect => ({ top, height, bottom: top + height }) as DOMRect
    }
    button.scrollIntoView = vi.fn()
    button.focus()
    const message = within(body).getAllByRole('status')[0]
    place(message, 470, 30)
    place(button, 300, 20)
    act(() => changed())
    expect(body).toHaveStyle({ scrollPaddingBottom: '30px' })
    expect(button.scrollIntoView).not.toHaveBeenCalled()
    place(button, 475, 20)
    act(() => changed())
    expect(button.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    place(message, 0, 0)
    act(() => changed())
    expect(body).toHaveStyle({ scrollPaddingBottom: '0px' })
  })
})

describe('for a step that gets another element', () => {
  it('forgets what was selected before picking begins, and when it ends', async () => {
    render(<PhoneRecorder {...props} />)
    await turnOn()
    for (const step of [2, null]) {
      await press([20, 60])
      expect(screen.getByTestId('inspect-outline')).toBeInTheDocument()
      act(() => useRecorderStore.setState({ pickingStep: step }))
      expect(screen.queryByTestId('inspect-outline')).toBeNull()
      expect(screen.getByRole('radio', { name: 'on' })).toBeChecked()
    }
  })

  const pickFor = async (step: object, answer: InspectedElement = login): Promise<void> => {
    useRecorderStore.setState({
      isRecording: false,
      recordingTarget: { kind: 'pick', stepId: 's' },
      activeTest: { id: 't', name: 'T', url: '', steps: [{ id: 's', ...step }] } as never
    })
    api.inspectPhoneElement.mockResolvedValue(answer)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
  }
  const pickingBegins = async (): Promise<void> => {
    act(() => useRecorderStore.setState({ pickingStep: 1 }))
    await press([20, 60])
  }
  const sameBox: InspectedElement = { ...login, options: [option('id', 'reliable', 'sameBox')] }

  it('has one button for that instead of tapping', async () => {
    await pickFor({ kind: 'click' })
    expect(screen.queryByRole('button', { name: 'tap' })).toBeNull()
    // The steps before it are still running
    expect(screen.getByRole('button', { name: 'useForStep' })).toBeDisabled()
    await pickingBegins()
    await clickOn('useForStep')
    expect(api.actOnPhone).toHaveBeenCalledWith(3, {
      kind: 'use',
      element: 1,
      option: 0,
      purpose: 'repick'
    })
  })

  it.each([
    [{ kind: 'click' }, true],
    [{ kind: 'assert', check: 'displayed' }, true],
    [{ kind: 'assert', check: 'textEquals' }, false]
  ])('%j can use what fills the same space: %s', async (step, enabled) => {
    api.provePhoneOption.mockResolvedValue({ what: 'sameBox', count: 1 })
    await pickFor(step, sameBox)
    await pickingBegins()
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'useForStep' })
    expect(!button.disabled).toBe(enabled)
  })
})

describe('search', () => {
  const type = async (text: string): Promise<void> => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
    await act(async () => vi.advanceTimersByTime(300))
  }
  beforeEach(async () => {
    vi.useFakeTimers()
    render(<PhoneRecorder {...props} />)
    await turnOn()
  })

  it('outlines what is on the screen, and goes through it with the arrows', async () => {
    api.searchPhoneElements.mockResolvedValue([0, 2, 3])
    await type('cart')
    expect(api.searchPhoneElements).toHaveBeenCalledWith(3, 'cart')
    expect(screen.getAllByTestId('search-outline')).toHaveLength(2)
    expect(screen.getByRole('search')).toHaveTextContent(
      'found {"count":3}, notOnScreen {"count":1}'
    )
    api.inspectPhoneElement.mockImplementation(async (_revision, { element: at }) => ({
      ...login,
      element: at
    }))
    const seen: number[] = []
    for (const name of ['next', 'next', 'next', 'previous']) {
      await clickOn(name)
      seen.push(api.inspectPhoneElement.mock.lastCall![1].element)
    }
    expect(seen).toEqual([0, 2, 0, 2])
  })

  it('waits until typing stops, and drops what is late', async () => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'c' } })
    await type('ca')
    expect(api.searchPhoneElements.mock.calls).toEqual([[3, 'ca']])
    let answer: (found: number[]) => void = () => undefined
    api.searchPhoneElements.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await type('car')
    await type('')
    await act(async () => answer([0]))
    expect(screen.queryByTestId('search-outline')).toBeNull()
  })

  it('looks again on the next screen', async () => {
    api.searchPhoneElements.mockResolvedValue([0])
    await type('cart')
    await show({ revision: 4 })
    expect(screen.queryByTestId('search-outline')).toBeNull()
    await act(async () => vi.advanceTimersByTime(300))
    expect(api.searchPhoneElements).toHaveBeenLastCalledWith(4, 'cart')
    expect(screen.getAllByTestId('search-outline')).toHaveLength(1)
  })

  it('outlines 200 at most, and says so', async () => {
    const many = Array.from({ length: 500 }, () => element(0))
    await show({ elements: many })
    api.searchPhoneElements.mockResolvedValue(many.map((_, i) => i))
    await type('row')
    expect(screen.getAllByTestId('search-outline')).toHaveLength(200)
    expect(screen.getByRole('search')).toHaveTextContent('tooMany {"count":200}')
  })
})

describe('Advanced', () => {
  const row = (depth: number, name: string | null, id = ''): TreeRow => ({
    depth,
    type: 'View',
    name: name === null ? null : shown(name),
    id: shown(id)
  })
  const rows = [row(0, 'All'), row(1, 'Login', 'login'), row(2, null), row(1, 'Below')]
  const open = async (): Promise<void> => {
    api.getPhoneTree.mockResolvedValue(rows)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    await clickOn('advanced')
  }
  const items = (): string[] => screen.getAllByRole('treeitem').map((item) => item.textContent!)
  const key = (name: string): void =>
    void fireEvent.keyDown(screen.getByRole('tree'), { key: name })
  const active = (): string | null => {
    const id = screen.getByRole('tree').getAttribute('aria-activedescendant')
    return document.getElementById(id!)!.textContent
  }

  it('asks for the tree only once it is open, and stays open next time', async () => {
    const first = render(<PhoneRecorder {...props} />)
    await turnOn()
    await press([20, 60])
    expect(api.getPhoneTree).not.toHaveBeenCalled()
    expect(api.getPhoneAttributes).not.toHaveBeenCalled()
    await clickOn('advanced')
    expect(api.getPhoneTree).toHaveBeenCalledWith(3)
    expect(api.getPhoneAttributes).toHaveBeenCalledWith(3, 1)
    first.unmount()
    render(<PhoneRecorder {...props} />)
    await turnOn()
    expect(screen.getByRole('tree')).toBeInTheDocument()
  })

  it('shows each element, and which are not on the screen or hidden', async () => {
    await open()
    expect(items()).toEqual(['▾ViewAll', '▾ViewLogin#login', 'Viewhidden', 'ViewBelow'])
    expect(screen.getAllByRole('treeitem')[3]).toHaveClass('text-neutral-md')
    expect(screen.getAllByRole('treeitem')[2]).toHaveAttribute('aria-level', '3')
    expect(screen.getAllByRole('treeitem')[3]).toHaveAttribute('aria-posinset', '2')
  })

  it('selects on the picture, and opens for what is selected there', async () => {
    await open()
    await act(async () => fireEvent.click(screen.getAllByRole('treeitem')[1]))
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(3, { element: 1 })
    act(() => key('Home'))
    act(() => key('ArrowLeft'))
    expect(items()).toEqual(['▸ViewAll'])
    api.inspectPhoneElement.mockResolvedValue({ ...login, element: 2 })
    await press([20, 110])
    expect(items()).toHaveLength(4)
    expect(screen.getAllByRole('treeitem')[2]).toHaveAttribute('aria-selected', 'true')
    expect(active()).toBe('Viewhidden')
  })

  it('works with the keyboard', async () => {
    await open()
    act(() => key('ArrowDown'))
    expect(active()).toContain('Login')
    act(() => key('ArrowRight'))
    expect(active()).toBe('Viewhidden')
    act(() => key('ArrowLeft'))
    expect(active()).toContain('Login')
    act(() => key('ArrowLeft'))
    expect(items()).toHaveLength(3)
    act(() => key('End'))
    expect(active()).toBe('ViewBelow')
    await act(async () => key('Enter'))
    expect(api.inspectPhoneElement).toHaveBeenLastCalledWith(3, { element: 3 })
  })

  it('draws only the rows in view, however many there are', async () => {
    const many = Array.from({ length: 20_000 }, (_, i) => row(Math.min(i, 1), `Row ${i}`))
    api.getPhoneTree.mockResolvedValue(many)
    render(<PhoneRecorder {...props} />)
    await turnOn()
    const start = performance.now()
    await clickOn('advanced')
    // The goal is half a second; a busy computer gets more
    expect(performance.now() - start).toBeLessThan(2000)
    expect(screen.getAllByRole('treeitem').length).toBeLessThan(60)
    act(() => key('End'))
    const tree = screen.getByRole('tree')
    fireEvent.scroll(tree, { target: { scrollTop: tree.scrollTop } })
    expect(items().some((text) => text.includes('Row 19999'))).toBe(true)
  })

  it('shows what the phone reports, and copies a value that may be seen', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    api.getPhoneAttributes.mockResolvedValue([
      { name: 'text', value: null },
      { name: 'class', value: 'android.widget.EditText' },
      { name: 'hint', value: '' }
    ])
    await open()
    expect(screen.getByText('selectForAttributes')).toBeInTheDocument()
    await press([20, 60])
    expect(screen.getByRole('row', { name: /^text/ })).toHaveTextContent('hidden')
    expect(screen.getAllByRole('button', { name: /copyValue/ })).toHaveLength(1)
    await clickOn(/copyValue/)
    expect(writeText).toHaveBeenCalledWith('android.widget.EditText')
  })
})
