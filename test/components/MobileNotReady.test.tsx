import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { MemoryRouter, Routes, Route } from 'react-router'
import MobileNotReady from '@components/MobileNotReady'
import RunPanel from '@components/RunPanel'
import type { MobileCheck } from '@shared/types/mobile'
import { useRunStore, type MobileNotReady as NotReady } from '@foundation/Stores/runStore'
import useProjectStore from '@foundation/Stores/projectStore'
import en from '@assets/translations/en.json'

const translate = (key: string, options: Record<string, string | number> = {}): string => {
  const find = (path: string): unknown =>
    path
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en)
  const value = find(key) ?? find(`${key}_${options.count === 1 ? 'one' : 'other'}`)
  if (typeof value !== 'string') return key
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''))
}
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: typeof translate } => ({ t: translate })
}))
vi.mock('i18next', () => ({ default: { t: (key: string): string => key } }))

const scope = { kind: 'all' } as const
const origin = { route: '/overview/tests/x', label: 'Login works' }
const notReady = (...checks: MobileCheck[]): NotReady => ({ checks, scope, origin })
const appium: MobileCheck = {
  id: 'appium',
  ok: false,
  detail: '',
  problem: 'portTaken'
}
const app = (detail: string): MobileCheck => ({
  id: 'app',
  ok: false,
  detail,
  problem: detail ? 'missing' : 'notChosen'
})
const appOk: MobileCheck = { id: 'app', ok: true, detail: 'a.app' }

const renderAt = (path: string, ui: JSX.Element): void => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={ui} />
      </Routes>
    </MemoryRouter>
  )
}

const start = vi.fn()

beforeEach(async () => {
  start.mockReset()
  ;(window as unknown as { api: object }).api = {
    setActiveProject: vi.fn().mockResolvedValue({ success: true }),
    readDirectory: vi.fn().mockResolvedValue([])
  }
  useProjectStore.setState({ projectPath: '/proj' })
  await act(async () => {})
  useRunStore.setState({
    run: null,
    origin: null,
    isActive: false,
    notReady: null,
    deviceFocusRequested: false,
    isStarting: false,
    start
  })
})

describe('MobileNotReady', () => {
  it('says what Appium lacks, with Try again and Run anyway', () => {
    const value = notReady(appium, appOk)
    renderAt('/overview/tests/x', <MobileNotReady notReady={value} />)

    expect(
      screen.getByText(/Another program is in the place where the tests look for Appium/)
    ).toBeInTheDocument()
    expect(screen.queryByTestId('mobile-check-app')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open device settings' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: false })
    fireEvent.click(screen.getByRole('button', { name: 'Run anyway' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: true })
  })

  it('says the app file is missing, with every way forward', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(app('/apps/Shop.app'))} />)

    expect(screen.getByText(/Raider can't find the app file \/apps\/Shop.app/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run anyway' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: false })
  })

  it('asks for an app file when none is chosen yet', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(app(''))} />)

    expect(screen.getByText(/Choose the app file in the device settings on the Files tab/)).toBeInTheDocument()
    expect(screen.queryByText(/can't find the app file/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open device settings' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run anyway' })).toBeInTheDocument()
  })

  it('lists everything that is missing', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(appium, app('a.app'))} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Open device settings' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run anyway' })).toBeInTheDocument()
  })

  describe('when the tests could run on a device nobody chose', () => {
    const show = (unsure: NotReady['unsure']): void =>
      renderAt('/overview', <MobileNotReady notReady={{ ...notReady(), unsure }} />)

    it('gives the line to add for the connected phone, and says where', () => {
      show({ reason: 'otherPhone', devices: ['R58M'] })
      expect(screen.getByText("The tests can't run yet")).toBeInTheDocument()
      expect(screen.getByText('udid: "R58M"')).toBeInTheDocument()
      expect(screen.getByText(/capabilities.yml. Add this line right below/)).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: false })
      // It would only stop again
      expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
    })

    it('gives one line for each when there are more', () => {
      show({ reason: 'otherPhone', devices: ['R58M', 'emulator-5556'] })
      expect(screen.getByText(/Add one of these lines/)).toBeInTheDocument()
      expect(screen.getByText('udid: "R58M"')).toBeInTheDocument()
      expect(screen.getByText('udid: "emulator-5556"')).toBeInTheDocument()
    })

    it('says what to do when Raider cannot tell which phones are connected', () => {
      show({ reason: 'unknownPhones' })
      expect(screen.getByText(/couldn't check which phones are connected/)).toBeInTheDocument()
      expect(screen.getByText(/Platform-Tools is installed/)).toBeInTheDocument()
      expect(screen.getByText(/add a line with udid/)).toBeInTheDocument()
    })

    it('never offers Run anyway, whatever else is missing', () => {
      const unsure = { reason: 'anyPhone' } as const
      renderAt('/overview', <MobileNotReady notReady={{ ...notReady(appium), unsure }} />)
      expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
    })

    it('says which line lets the tests run on any iPhone', () => {
      show({ reason: 'anyPhone' })
      expect(screen.getByText(/Delete the line that says udid: auto/)).toBeInTheDocument()
      expect(screen.getByText(/replace the word auto/)).toBeInTheDocument()
    })
  })

  it('says everything is ready once the last thing was fixed', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(appOk)} />)
    expect(screen.getByText('Everything is ready to run tests')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
  })

  it('can be dismissed', () => {
    useRunStore.setState({ notReady: notReady(appium, appOk) })
    renderAt('/overview', <MobileNotReady notReady={notReady(appium, appOk)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(useRunStore.getState().notReady).toBeNull()
  })

  it('Try again is off while a check is running', () => {
    useRunStore.setState({ isStarting: true })
    renderAt('/overview', <MobileNotReady notReady={notReady(app('/a.app'))} />)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDisabled()
  })

  it('Open device settings asks the project page to show them', () => {
    renderAt('/overview/tests/x', <MobileNotReady notReady={notReady(app(''))} />)

    fireEvent.click(screen.getByRole('button', { name: 'Open device settings' }))
    expect(useRunStore.getState().deviceFocusRequested).toBe(true)
  })
})

describe('RunPanel with a not-ready run', () => {
  it('shows it where the run was started from', () => {
    useRunStore.setState({ notReady: notReady(appium, appOk) })
    renderAt('/overview/tests/x', <RunPanel routeKey="/overview/tests/x" />)
    expect(screen.getByRole('button', { name: 'Run anyway' })).toBeInTheDocument()
  })

  it("shows a run of the Tests list on Overview, which has the list's panel", () => {
    const listOrigin = { route: '/overview/tests', label: '2 tests' }
    useRunStore.setState({ notReady: { ...notReady(appium), origin: listOrigin } })
    renderAt('/overview', <RunPanel routeKey="/overview" />)
    expect(screen.getByRole('button', { name: 'Run anyway' })).toBeInTheDocument()
  })

  it('shows nothing on another page', () => {
    useRunStore.setState({ notReady: notReady(appium, appOk) })
    renderAt('/overview', <RunPanel routeKey="/overview" />)
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
  })

  it('clears when the project switches', async () => {
    useRunStore.setState({
      notReady: notReady(appium, appOk),
      deviceFocusRequested: true
    })
    await act(async () => {
      useProjectStore.setState({ projectPath: '/other' })
    })
    expect(useRunStore.getState().notReady).toBeNull()
    expect(useRunStore.getState().deviceFocusRequested).toBe(false)
  })
})
