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
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en)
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
  problem: 'portTaken',
  canSkip: true
}
const app = (detail: string): MobileCheck => ({
  id: 'app',
  ok: false,
  detail,
  problem: detail ? 'missing' : 'notChosen',
  canSkip: false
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

    expect(screen.getByText(/Another program is using port 4723/)).toBeInTheDocument()
    expect(screen.queryByTestId('mobile-check-app')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open device settings' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: false })
    fireEvent.click(screen.getByRole('button', { name: 'Run anyway' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: true })
  })

  it('says the app file is missing, with Try again and Open device settings', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(app('/apps/Shop.app'))} />)

    expect(screen.getByText(/Raider can't find the app file \/apps\/Shop.app/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(start).toHaveBeenLastCalledWith(scope, origin, { skipMobileCheck: false })
  })

  it('asks for an app file when none is chosen yet', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(app(''))} />)

    expect(screen.getByText(/Choose the app file to test before running/)).toBeInTheDocument()
    expect(screen.queryByText(/can't find the app file/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open device settings' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
  })

  it('lists everything that is missing, and offers no Run anyway without the app', () => {
    renderAt('/overview', <MobileNotReady notReady={notReady(appium, app('a.app'))} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Open device settings' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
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
