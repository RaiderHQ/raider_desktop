import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import MobileSetup from '@components/MobileSetup'
import RunPanel from '@components/RunPanel'
import { MemoryRouter } from 'react-router'
import { subscribeMobileEvents, useMobileStore } from '@foundation/Stores/mobileStore'
import { useRunStore } from '@foundation/Stores/runStore'
import useProjectStore from '@foundation/Stores/projectStore'
import type { AppiumSetupResult, MobileCheck, MobileEvent } from '@shared/types/mobile'
import en from '@assets/translations/en.json'

const translate = (key: string, options: Record<string, unknown> = {}): string => {
  const find = (path: string): unknown =>
    path
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en)
  const value = find(key) ?? find(`${key}_${options.count === 1 ? 'one' : 'other'}`)
  if (typeof value !== 'string') throw new Error(`No text for ${key}`)
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''))
}
vi.mock('react-i18next', () => ({
  useTranslation: (): object => ({ t: translate, i18n: { language: 'en' } })
}))
vi.mock('i18next', () => ({ default: { t: (key: string): string => key } }))

const PROJECT = '/shop'
const OK: MobileCheck[] = [
  { id: 'appium', ok: true, detail: '' },
  { id: 'app', ok: true, detail: 'a.app' }
]
const NO_APPIUM: MobileCheck[] = [
  { id: 'appium', ok: false, detail: '', problem: 'notInstalled' },
  { id: 'driver', ok: false, detail: '', problem: 'notInstalled' },
  OK[1]
]
const INFO = {
  packages: [{ name: 'appium', version: '3.9.1' }],
  source: 'registry.npmjs.org',
  sizeMb: 160,
  folder: '/data/appium',
  installing: false
}

let emit: (event: MobileEvent) => void
let finish: (result: AppiumSetupResult) => void
const api = {
  checkMobileReady: vi.fn(),
  getAppiumSetup: vi.fn(),
  setUpAppium: vi.fn(),
  cancelAppiumSetup: vi.fn().mockResolvedValue(undefined),
  cancelMobilePrepare: vi.fn().mockResolvedValue(undefined),
  openDocs: vi.fn().mockResolvedValue({ success: true }),
  onMobileEvent: vi.fn((callback: (event: MobileEvent) => void) => {
    emit = callback
    return vi.fn()
  }),
  setActiveProject: vi.fn().mockResolvedValue({ success: true }),
  readDirectory: vi.fn().mockResolvedValue([])
}
const answer = (checks: MobileCheck[]): void => {
  api.checkMobileReady.mockResolvedValue({ ready: checks.every(({ ok }) => ok), checks })
}

beforeEach(async () => {
  vi.clearAllMocks()
  // @ts-expect-error - partial window.api
  window.api = api
  api.getAppiumSetup.mockResolvedValue(INFO)
  api.setUpAppium.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
  await act(async () => useProjectStore.setState({ projectPath: PROJECT }))
  useMobileStore.setState({ readiness: null, setup: null, setupError: null, preparing: null })
  useRunStore.setState({ run: null, notReady: null, isStarting: false, startingFrom: null })
  subscribeMobileEvents()
})

const show = async (): Promise<void> => {
  await act(async () => void render(<MobileSetup projectPath={PROJECT} />))
}
const press = async (name: string): Promise<void> => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
}

describe('the checklist', () => {
  it('says that the tests run on the device in the file, folded or not', async () => {
    const line = "This project's settings name another device, so tests run on that one."
    api.checkMobileReady.mockResolvedValue({ ready: true, checks: OK, otherDevice: true })
    await show()
    expect(screen.queryByText('Everything is ready to run tests')).not.toBeInTheDocument()
    expect(screen.getByText(/^Ready, except for the device/)).toBeInTheDocument()
    expect(screen.getByText(line)).toBeInTheDocument()
    await press('Testing on a phone')
    expect(screen.getByText(line)).toBeInTheDocument()
    // The file was changed
    answer(OK)
    await press('Check again')
    expect(screen.queryByText(line)).not.toBeInTheDocument()
    expect(screen.getByText('Everything is ready to run tests')).toBeInTheDocument()
  })

  it('is one line when everything is ready, and unfolds', async () => {
    answer(OK)
    await show()
    expect(screen.getByText('Everything is ready to run tests')).toBeInTheDocument()
    expect(screen.queryByTestId('mobile-check-app')).not.toBeInTheDocument()
    await press('Testing on a phone')
    expect(screen.getByTestId('mobile-check-app')).toHaveTextContent('App file: Ready')
  })

  it('says what to do about each thing, and looks again when the user comes back', async () => {
    answer(NO_APPIUM)
    await show()
    expect(screen.getByText('2 things to do before the first run')).toBeInTheDocument()
    expect(screen.getByTestId('mobile-check-appium')).toHaveTextContent('Raider can set it up')
    answer(OK)
    // The checks start programs: not again for each change of window
    const now = vi.spyOn(performance, 'now')
    await act(async () => void window.dispatchEvent(new Event('focus')))
    expect(api.checkMobileReady).toHaveBeenCalledTimes(1)
    now.mockReturnValue(performance.now() + 10_000)
    await act(async () => void window.dispatchEvent(new Event('focus')))
    expect(api.checkMobileReady).toHaveBeenCalledTimes(2)
    now.mockRestore()
    expect(screen.getByText('Everything is ready to run tests')).toBeInTheDocument()
  })

  it('is not shown for BrowserStack, or next to a stopped run', async () => {
    answer([])
    await show()
    expect(screen.queryByTestId('mobile-setup')).not.toBeInTheDocument()
    await act(async () => {
      useMobileStore.setState({ readiness: { projectPath: PROJECT, checks: OK } })
    })
    expect(screen.getByTestId('mobile-setup')).toBeInTheDocument()
    // A test's own page has a panel of its own for it
    const elsewhere = { route: '/overview/tests/login', label: '' }
    await act(async () => {
      useRunStore.setState({ notReady: { checks: OK, scope: { kind: 'all' }, origin: elsewhere } })
    })
    expect(screen.getByTestId('mobile-setup')).toBeInTheDocument()
    const origin = { route: '/overview/tests', label: '' }
    await act(async () => {
      useRunStore.setState({ notReady: { checks: OK, scope: { kind: 'all' }, origin } })
    })
    expect(screen.queryByTestId('mobile-setup')).not.toBeInTheDocument()
  })

  it('leaves a run that was stopped for its device as it is', async () => {
    const run = { scope: { kind: 'all' }, origin: { route: '/overview', label: '' } } as const
    const stopped = { ...run, checks: [], unsure: { reason: 'anyPhone' } } as const
    useRunStore.setState({ notReady: { ...stopped, checks: [] } })
    answer(NO_APPIUM)
    await act(() => useMobileStore.getState().refresh(PROJECT))
    expect(useRunStore.getState().notReady).toEqual(stopped)
    // One that lacks something hears about it
    useRunStore.setState({ notReady: { ...run, checks: [] } })
    await act(() => useMobileStore.getState().refresh(PROJECT))
    expect(useRunStore.getState().notReady).toEqual({ ...run, checks: NO_APPIUM })
  })
})

describe('Set up Appium', () => {
  it('says what is downloaded first, and does nothing when that is cancelled', async () => {
    answer(NO_APPIUM)
    await show()
    await press('Set up Appium')
    expect(
      screen.getByText(/appium 3\.9\.1 from registry\.npmjs\.org.*160 MB in \/data\/appium/)
    ).toBeInTheDocument()
    await press('Cancel')
    expect(api.setUpAppium).not.toHaveBeenCalled()
  })

  it('shows its progress, can be cancelled, and checks again when done', async () => {
    answer(NO_APPIUM)
    await show()
    await press('Set up Appium')
    await press('Download and set up')
    expect(api.setUpAppium).toHaveBeenCalledWith(PROJECT)
    await act(async () => emit({ type: 'setup', packages: 12 }))
    expect(screen.getByRole('status')).toHaveTextContent('12 parts downloaded')
    await press('Cancel')
    expect(api.cancelAppiumSetup).toHaveBeenCalled()
    answer(OK)
    await act(async () => finish({ ok: true }))
    expect(screen.getByText('Everything is ready to run tests')).toBeInTheDocument()
  })

  it('says why it failed and can be tried again; a cancel is no failure', async () => {
    answer(NO_APPIUM)
    await show()
    for (const [error, shown] of [
      ['stalled', true],
      ['cancelled', false]
    ] as const) {
      await press('Set up Appium')
      await press('Download and set up')
      await act(async () => finish({ error }))
      expect(screen.queryByRole('alert') !== null).toBe(shown)
    }
    expect(screen.getByRole('button', { name: 'Set up Appium' })).toBeEnabled()
  })

  it('links to Node.js instead when that is missing', async () => {
    answer([{ id: 'appium', ok: false, detail: '', problem: 'noNode' }, NO_APPIUM[1]])
    await show()
    expect(screen.queryByRole('button', { name: 'Set up Appium' })).not.toBeInTheDocument()
    await press('Get Node.js')
    expect(api.openDocs).toHaveBeenCalledWith('nodejs.download')
  })

  it('takes up a setup that was going on before a reload', async () => {
    answer(NO_APPIUM)
    api.getAppiumSetup.mockResolvedValue({ ...INFO, installing: true })
    await show()
    expect(screen.getByTestId('appium-setup-progress')).toBeInTheDocument()
    await act(async () => emit({ type: 'setupFinished', result: { error: 'offline' } }))
    expect(screen.getByRole('alert')).toHaveTextContent("couldn't reach the download server")
  })
})

describe('getting a phone ready for a run', () => {
  it('shows what is happening where the run was started, with Cancel', async () => {
    useRunStore.setState({
      isStarting: true,
      startingFrom: { route: '/overview/tests', label: '' }
    })
    render(
      <MemoryRouter>
        <RunPanel routeKey="/overview" />
      </MemoryRouter>
    )
    await act(async () => emit({ type: 'prepare', step: 'waitingForDevice', device: 'iPhone 17' }))
    expect(screen.getByTestId('mobile-preparing')).toHaveTextContent('Waiting for iPhone 17')
    await press('Cancel')
    expect(api.cancelMobilePrepare).toHaveBeenCalled()
    await act(async () => emit({ type: 'prepared' }))
    expect(screen.queryByTestId('mobile-preparing')).not.toBeInTheDocument()
  })
})
