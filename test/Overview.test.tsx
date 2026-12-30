import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import Overview from '@pages/Overview'
import { dispatchMenuCommand } from '@foundation/menuCommands'
import '@testing-library/jest-dom'
import useTitleStore from '@foundation/Stores/titleStore'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import { Link, MemoryRouter, Route, Routes } from 'react-router'
import useRecorderStore from '@foundation/Stores/recorderStore'
import useProjectStore from '@foundation/Stores/projectStore'
import toast from 'react-hot-toast'
import { useRunStore } from '@foundation/Stores/runStore'
import { useSchedulesFocusStore } from '@foundation/Stores/schedulesFocusStore'
import type { RunView } from '@foundation/run/runModel'

// Mocking necessary modules and hooks
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string) => string } => ({
    t: (key: string): string => key
  })
}))

vi.mock('@components/Library/Folder', () => ({
  default: ({
    name,
    onRunTests,
    runDisabled,
    runDisabledReason,
    onFileClick,
    dirtyPath
  }: {
    runDisabledReason?: string
    dirtyPath?: string
    name: string | undefined
    onRunTests?: () => void
    runDisabled?: boolean
    onFileClick?: (path: string) => void
  }): JSX.Element => (
    <div data-testid="folder" data-dirty-path={dirtyPath ?? ''}>
      {name}
      {onRunTests && (
        <button
          data-testid="run-tests"
          data-disabled-reason={runDisabledReason ?? ''}
          onClick={onRunTests}
          disabled={runDisabled}
        />
      )}
      {/* Two files to click, for the inline editor */}
      <button onClick={() => onFileClick?.('/fake/project/spec/a_spec.rb')}>a_spec.rb</button>
      <button onClick={() => onFileClick?.('/fake/project/spec/b_spec.rb')}>b_spec.rb</button>
    </div>
  )
}))

vi.mock('@components/ProjectDashboard', () => ({
  default: (): JSX.Element => <div data-testid="project-dashboard">ProjectDashboard</div>
}))

vi.mock('@components/Editor', () => ({
  default: ({
    value,
    onChange
  }: {
    value: string
    onChange?: (value: string) => void
  }): JSX.Element => (
    <textarea
      data-testid="editor"
      defaultValue={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  )
}))

vi.mock('@foundation/helpers', () => ({
  getFileLanguage: (): string => 'ruby'
}))

const mockNavigate = vi.fn()
vi.mock('react-router', async () => {
  const original = await vi.importActual('react-router')
  return {
    ...original,
    useNavigate: (): (() => void) => mockNavigate
  }
})

vi.mock('@foundation/Stores/rubyStore', () => ({
  __esModule: true,
  default: Object.assign(
    // Honours a selector, as zustand does (a new object per call would re-run effects forever)
    vi.fn((select?: (s: object) => unknown) => {
      const state = { rubyCommand: '/usr/bin/ruby', setRubyCommand: vi.fn() }
      return select ? select(state) : state
    }),
    { getState: (): { rubyCommand: string } => ({ rubyCommand: '/usr/bin/ruby' }) }
  )
}))

// The project opens on the Tests tab; most of these tests are about the Files tab
const openFilesTab = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByText('overview.tabs.files'))
  })
}

const mockApi = {
  // The Tests tab's Schedules panel: an older ruby_raider, so it never lists
  schedulesStatus: vi.fn().mockResolvedValue({
    supported: false,
    version: null,
    needsInstall: false,
    needsRun: false,
    oldSchedules: false,
    platform: 'darwin'
  }),
  openDocs: vi.fn().mockResolvedValue({ success: true }),
  listProjectTests: vi.fn().mockResolvedValue([]),
  getTests: vi.fn().mockResolvedValue([]),
  readDirectory: vi.fn().mockResolvedValue([]),
  setActiveProject: vi.fn().mockResolvedValue({ success: true }),
  scaffoldGenerate: vi.fn().mockResolvedValue({ success: true, output: '' }),
  updateBrowserUrl: vi.fn().mockResolvedValue({ success: true }),
  updateBrowserType: vi.fn().mockResolvedValue({ success: true }),
  updateBrowserOptions: vi.fn().mockResolvedValue({ success: true }),
  updateHeadlessMode: vi.fn().mockResolvedValue({ success: true }),
  getProjectConfig: vi.fn().mockResolvedValue({ success: true, config: {} }),
  isQuickProject: vi.fn().mockResolvedValue(false),
  selectFolder: vi.fn().mockResolvedValue(null),
  saveQuickProjectTo: vi.fn(),
  getRecorderSettings: vi.fn().mockResolvedValue({ implicitWait: 3, explicitWait: 15 }),
  updateRecordingSettings: vi.fn().mockResolvedValue({ success: true }),
  updateTimeout: vi.fn().mockResolvedValue({ success: true }),
  updateViewport: vi.fn().mockResolvedValue({ success: true }),
  readFile: vi.fn().mockResolvedValue({ success: true, data: '' }),
  readResults: vi.fn().mockResolvedValue({ success: true, data: '' }),
  editFile: vi.fn().mockResolvedValue({ success: true }),
  trashProjectEntry: vi.fn().mockResolvedValue({ success: true }),
  renameProjectEntry: vi.fn().mockResolvedValue({ success: true, path: '' }),
  duplicateProjectEntry: vi.fn().mockResolvedValue({ success: true, path: '' }),
  getDeviceSettings: vi.fn().mockResolvedValue({
    platform: 'ios',
    runOn: 'ios',
    ios: { deviceName: 'iPhone 15', platformVersion: '17.0', app: 'a.app' }
  }),
  checkMobileReady: vi.fn().mockResolvedValue({ ready: true, checks: [] }),
  listMobileDevices: vi.fn().mockResolvedValue([]),
  getAppiumSetup: vi.fn().mockResolvedValue(null),
  startRun: vi.fn().mockResolvedValue({ runId: 'r1' }),
  getRunDefaults: vi.fn().mockResolvedValue({ recommendedWorkers: 2, maxWorkers: 8 }),
  onTestsUpdated: vi.fn(() => vi.fn()),
  onSchedulesChanged: vi.fn(() => vi.fn())
}

// Web controls only show once the layout is known
const webLayout = {
  framework: 'rspec',
  automation: 'selenium',
  specPath: 'spec',
  featurePath: 'features',
  helperPath: 'helpers',
  waitHelper: false,
  recordable: true
} as const

const mobileLayout = {
  ...webLayout,
  automation: 'appium',
  recordable: true
} as const

beforeEach(async () => {
  useTestsListStore.setState({ rows: null, tests: [] })
  vi.clearAllMocks()
  localStorage.clear()
  // @ts-expect-error - Mocking window.api
  window.api = mockApi
  // A project switch clears the layout and re-activates, so settle that before setting one
  useProjectStore.setState({ projectPath: '/fake/project', files: [] })
  await act(async () => {})
  useProjectStore.setState({ layout: webLayout })
  useRunStore.setState({
    run: null,
    origin: null,
    isActive: false,
    notReady: null,
    deviceFocusRequested: false,
    freshLoginNext: false
  })
  useRecorderStore.setState({ isRunning: false })
})

describe('Overview Page', (): void => {
  it('renders correctly with a project path', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    expect(screen.getByTestId('folder')).toHaveTextContent('project')
  })

  it('shows a tooltip on each tab on focus', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    const tabs: [string, string][] = [
      ['overview.tabs.tests', 'tooltips.overview.tabTests'],
      ['overview.tabs.files', 'tooltips.overview.tabFiles'],
      ['overview.tabs.dashboard', 'tooltips.overview.tabDashboard']
    ]
    for (const [name, key] of tabs) {
      const tab = screen.getByRole('button', { name })
      fireEvent.focus(tab)
      expect(screen.getByRole('tooltip')).toHaveTextContent(key)
      fireEvent.blur(tab)
    }
  })

  it('navigates to /start-project if no project path is set', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: null, files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    expect(mockNavigate).toHaveBeenCalledWith('/start-project')
  })

  describe('a mobile project', () => {
    beforeEach(() => useProjectStore.setState({ layout: mobileLayout }))
    const open = async (): Promise<void> => {
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
    }

    it('opens on its tests, without schedules or recording settings', async (): Promise<void> => {
      await open()
      expect(screen.getByText('overview.tabs.dashboard')).toBeInTheDocument()
      expect(screen.queryByTestId('schedules-toggle')).not.toBeInTheDocument()
      expect(screen.queryByText('settings.recording.title')).not.toBeInTheDocument()
      expect(mockApi.schedulesStatus).not.toHaveBeenCalled()
    })

    it('starts nothing while a run is being started', async (): Promise<void> => {
      await open()
      await openFilesTab()
      act(() => useRunStore.setState({ isStarting: true }))
      expect(screen.getByTestId('overview-rerun-failed-btn')).toBeDisabled()
      const start = vi.spyOn(useRunStore.getState(), 'start')
      await act(async () => dispatchMenuCommand('run'))
      expect(start).not.toHaveBeenCalled()
      act(() => useRunStore.setState({ isStarting: false }))
      await act(async () => dispatchMenuCommand('run'))
      expect(start).toHaveBeenCalledTimes(1)
      start.mockRestore()
    })

    it('has device settings in place of the website ones', async (): Promise<void> => {
      await open()
      await openFilesTab()
      fireEvent.click(screen.getByTestId('overview-more-options'))
      expect(screen.getByTestId('device-settings')).toBeInTheDocument()
      expect(screen.getByTestId('folder')).toBeInTheDocument()
      expect(screen.getByTestId('overview-quarantined-fails-toggle')).toBeInTheDocument()
      for (const id of [
        'overview-url-input',
        'overview-browser-select',
        'overview-headless-toggle',
        'overview-parallel-toggle',
        'overview-workers-input',
        'overview-reuse-logins',
        'overview-fresh-login'
      ]) {
        expect(screen.queryByTestId(id)).not.toBeInTheDocument()
      }
      expect(screen.queryByLabelText('settings.timeout.label')).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText('settings.recording.implicitWait.label')
      ).not.toBeInTheDocument()
    })

    it('a device focus request opens the Files tab, unfolds the settings and focuses the app file', async () => {
      localStorage.setItem('filesSettingsCollapsed', '1')
      await open()
      await act(async () => useRunStore.getState().setDeviceFocusRequested(true))
      expect(document.getElementById('overview-settings-body')).toBeVisible()
      expect(screen.getByTestId('device-ios-app')).toHaveFocus()
      expect(useRunStore.getState().deviceFocusRequested).toBe(false)
    })
  })

  it('opens on the Tests tab first', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    // The project menu comes first in the row; the tabs follow it
    const buttons = screen.getAllByRole('button')
    expect(buttons[0]).toBe(screen.getByTestId('project-menu'))
    expect(buttons[1]).toHaveTextContent('overview.tabs.tests')
    expect(screen.getByText('tests.empty')).toBeInTheDocument()
    expect(screen.queryByTestId('folder')).not.toBeInTheDocument()
  })

  it('the Tests tab empty state links to how recording works', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    fireEvent.click(screen.getByText('docs.howRecordingWorks'))
    expect(mockApi.openDocs).toHaveBeenCalledWith('docs.recorder')
  })

  it('renders Files and Dashboard tabs, and no Scaffolding tab', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    expect(screen.getByText('overview.tabs.files')).toBeInTheDocument()
    expect(screen.getByText('overview.tabs.dashboard')).toBeInTheDocument()
    // Pages, specs, components and helpers are generated from the Files menu
    expect(screen.queryByText('overview.tabs.scaffold')).not.toBeInTheDocument()
  })

  it('shows file tree by default on Files tab', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    expect(screen.getByTestId('folder')).toBeInTheDocument()
  })

  it('a banner click (focus request) switches to the Tests tab with the Schedules panel open', async () => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    localStorage.setItem('schedulesPanelOpen:/fake/project', '0')
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    fireEvent.click(screen.getByText('overview.tabs.dashboard'))
    expect(screen.queryByTestId('schedules-toggle')).toBeNull()
    await act(async () => useSchedulesFocusStore.getState().focus('/fake/project'))
    expect(screen.queryByTestId('project-dashboard')).toBeNull()
    expect(await screen.findByTestId('schedules-toggle')).toHaveAttribute('aria-expanded', 'true')
    localStorage.removeItem('schedulesPanelOpen:/fake/project')
  })

  it('shows ProjectDashboard when Dashboard tab is clicked', async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    fireEvent.click(screen.getByText('overview.tabs.dashboard'))

    expect(screen.getByTestId('project-dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('folder')).not.toBeInTheDocument()
  })
})

describe('Overview Settings Toolbar', (): void => {
  const renderOverview = async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()
  }

  it('renders base URL input, browser select, and headless toggle on Files tab', async () => {
    await renderOverview()

    expect(screen.getByTestId('overview-url-input')).toBeInTheDocument()
    expect(screen.getByTestId('overview-browser-select')).toBeInTheDocument()
    expect(screen.getByText('overview.settings.headlessLabel')).toBeInTheDocument()
  })

  it('collapses the settings to their header and remembers it', async () => {
    await renderOverview()
    const toggle = screen.getByTestId('overview-settings-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(screen.getByTestId('overview-settings-toggle')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('overview-url-input')).not.toBeVisible()
    expect(screen.getByTestId('overview-browser-select')).not.toBeVisible()
    expect(localStorage.getItem('filesSettingsCollapsed')).toBe('1')
  })

  it('opens collapsed when it was collapsed last time', async () => {
    localStorage.setItem('filesSettingsCollapsed', '1')
    await renderOverview()
    expect(screen.getByTestId('overview-url-input')).not.toBeVisible()
    fireEvent.click(screen.getByTestId('overview-settings-toggle'))
    expect(screen.getByTestId('overview-url-input')).toBeVisible()
    expect(localStorage.getItem('filesSettingsCollapsed')).toBe('0')
  })

  it('keeps the browser login and recorder wait controls for a web project', async () => {
    useProjectStore.setState({ layout: webLayout })
    await renderOverview()

    fireEvent.click(screen.getByTestId('overview-more-options'))
    expect(screen.getByTestId('overview-reuse-logins')).toBeInTheDocument()
    expect(screen.getByTestId('overview-fresh-login')).toBeInTheDocument()
    expect(screen.getByLabelText('settings.recording.implicitWait.label')).toBeInTheDocument()
    expect(screen.getByLabelText('settings.recording.explicitWait.label')).toBeInTheDocument()
  })

  it('does not fall back to stored browser settings for a mobile project', async () => {
    localStorage.setItem('browserUrl', 'https://stored-url.com')
    mockApi.getProjectConfig.mockResolvedValueOnce({
      success: true,
      config: { baseUrl: 'https://from-config.com', browser: 'firefox', headless: true }
    })
    useProjectStore.setState({ layout: mobileLayout, projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })

    expect(localStorage.getItem('browserUrl')).toBe('https://stored-url.com')
    expect(localStorage.getItem('selectedBrowser')).toBeNull()
    expect(localStorage.getItem('headless')).toBeNull()
  })

  it('keeps the web settings for a selenium project', async () => {
    useProjectStore.setState({ layout: webLayout })
    await renderOverview()

    expect(screen.getByTestId('overview-url-input')).toBeInTheDocument()
    expect(screen.getByTestId('overview-browser-select')).toBeInTheDocument()
    expect(screen.getByTestId('overview-headless-toggle')).toBeInTheDocument()
    expect(screen.getByLabelText('settings.timeout.label')).toBeInTheDocument()
    expect(screen.getByText('settings.section.browserOptions')).toBeInTheDocument()
  })

  it('hides what testing on a phone needs while recording: the picture needs the room', async () => {
    mockApi.checkMobileReady.mockResolvedValueOnce({
      ready: true,
      checks: [{ id: 'app', ok: true, detail: '' }]
    })
    useProjectStore.setState({ layout: mobileLayout })
    await renderOverview()
    const bar = await screen.findByTestId('mobile-setup')
    expect(bar).toBeVisible()
    act(() => useRecorderStore.getState().setRecordingTarget({ kind: 'draft' }))
    expect(bar).not.toBeVisible()
    act(() => useRecorderStore.getState().setRecordingTarget(null))
    expect(bar).toBeVisible()
  })

  it('shows no web settings until the layout is known', async () => {
    useProjectStore.setState({ layout: null })
    await renderOverview()

    expect(screen.queryByTestId('overview-url-input')).not.toBeInTheDocument()
    expect(screen.queryByTestId('overview-browser-select')).not.toBeInTheDocument()
    expect(screen.queryByTestId('overview-headless-toggle')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('settings.timeout.label')).not.toBeInTheDocument()
  })

  it('discards a web config load that lands after the layout says mobile', async () => {
    let resolveConfig: (value: unknown) => void = () => {}
    mockApi.getProjectConfig.mockImplementationOnce(
      () => new Promise((resolve) => (resolveConfig = resolve))
    )
    useProjectStore.setState({ layout: null })
    await renderOverview()

    await act(async () => {
      useProjectStore.setState({ layout: mobileLayout })
    })
    await act(async () => {
      resolveConfig({
        success: true,
        config: { baseUrl: 'https://late.com', browser: 'firefox', headless: true }
      })
    })

    expect(localStorage.getItem('browserUrl')).toBeNull()
    expect(localStorage.getItem('selectedBrowser')).toBeNull()
    expect(localStorage.getItem('headless')).toBeNull()
    expect(screen.getByTestId('device-settings')).toBeInTheDocument()
  })

  it('settings toolbar is not visible on the Dashboard tab', async () => {
    await renderOverview()

    fireEvent.click(screen.getByText('overview.tabs.dashboard'))

    expect(screen.queryByTestId('overview-url-input')).not.toBeInTheDocument()
    expect(screen.queryByTestId('overview-browser-select')).not.toBeInTheDocument()
  })

  it('loads base URL from localStorage on mount', async () => {
    localStorage.setItem('browserUrl', 'https://stored-url.com')
    await renderOverview()

    expect(screen.getByTestId('overview-url-input')).toHaveValue('https://stored-url.com')
  })

  it('loads selected browser from localStorage on mount', async () => {
    localStorage.setItem('selectedBrowser', 'firefox')
    await renderOverview()

    expect(screen.getByTestId('overview-browser-select')).toHaveValue('firefox')
  })

  it('loads headless state from localStorage on mount', async () => {
    localStorage.setItem('headless', 'true')
    await renderOverview()

    const headlessSwitch = screen.getByTestId('overview-headless-toggle')
    expect(headlessSwitch).toHaveAttribute('aria-checked', 'true')
  })

  it('calls updateBrowserUrl on blur and saves to localStorage', async () => {
    await renderOverview()

    const urlInput = screen.getByTestId('overview-url-input')
    fireEvent.change(urlInput, { target: { value: 'https://new-url.com' } })
    fireEvent.blur(urlInput)

    await waitFor(() => {
      expect(mockApi.updateBrowserUrl).toHaveBeenCalledWith('/fake/project', 'https://new-url.com')
    })
    expect(localStorage.getItem('browserUrl')).toBe('https://new-url.com')
  })

  it('calls updateBrowserUrl on Enter key press', async () => {
    await renderOverview()

    const urlInput = screen.getByTestId('overview-url-input')
    fireEvent.change(urlInput, { target: { value: 'https://enter-url.com' } })
    fireEvent.keyDown(urlInput, { key: 'Enter' })

    await waitFor(() => {
      expect(mockApi.updateBrowserUrl).toHaveBeenCalledWith(
        '/fake/project',
        'https://enter-url.com'
      )
    })
  })

  it('does not call updateBrowserUrl when no project path', async () => {
    useProjectStore.setState({ projectPath: null, files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()

    // The component redirects when no project, so the input won't be there
    expect(mockApi.updateBrowserUrl).not.toHaveBeenCalled()
  })

  it('calls updateBrowserType on dropdown change and saves to localStorage', async () => {
    await renderOverview()

    const browserSelect = screen.getByTestId('overview-browser-select')
    fireEvent.change(browserSelect, { target: { value: 'firefox' } })

    await waitFor(() => {
      expect(mockApi.updateBrowserType).toHaveBeenCalledWith('/fake/project', 'firefox')
    })
    expect(localStorage.getItem('selectedBrowser')).toBe('firefox')
  })

  it('calls updateHeadlessMode when toggle is turned on', async () => {
    await renderOverview()

    const headlessSwitch = screen.getByTestId('overview-headless-toggle')
    fireEvent.click(headlessSwitch)

    await waitFor(() => {
      expect(mockApi.updateHeadlessMode).toHaveBeenCalledWith('/fake/project', true)
    })
    expect(localStorage.getItem('headless')).toBe('true')
  })

  it('calls updateHeadlessMode with false when toggle is turned off', async () => {
    localStorage.setItem('headless', 'true')
    mockApi.getProjectConfig.mockResolvedValueOnce({
      success: true,
      config: { headless: true }
    })
    await renderOverview()

    const headlessSwitch = screen.getByTestId('overview-headless-toggle')
    fireEvent.click(headlessSwitch)

    await waitFor(() => {
      expect(mockApi.updateHeadlessMode).toHaveBeenCalledWith('/fake/project', false)
    })
    expect(localStorage.getItem('headless')).toBe('false')
  })

  it('reverts headless toggle on API failure', async () => {
    mockApi.updateHeadlessMode.mockResolvedValueOnce({ success: false })
    await renderOverview()

    const headlessSwitch = screen.getByTestId('overview-headless-toggle')
    expect(headlessSwitch).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(headlessSwitch)

    await waitFor(() => {
      expect(headlessSwitch).toHaveAttribute('aria-checked', 'false')
    })
  })

  it('shows error toast when URL update fails', async () => {
    mockApi.updateBrowserUrl.mockResolvedValueOnce({ success: false })
    await renderOverview()

    const urlInput = screen.getByTestId('overview-url-input')
    fireEvent.change(urlInput, { target: { value: 'https://fail.com' } })
    fireEvent.blur(urlInput)

    await waitFor(() => {
      expect(mockApi.updateBrowserUrl).toHaveBeenCalled()
    })
    // URL should NOT be saved to localStorage on failure
    expect(localStorage.getItem('browserUrl')).toBeNull()
  })

  it('shows error toast when browser update fails', async () => {
    mockApi.updateBrowserType.mockResolvedValueOnce({ success: false })
    await renderOverview()

    const browserSelect = screen.getByTestId('overview-browser-select')
    fireEvent.change(browserSelect, { target: { value: 'firefox' } })

    await waitFor(() => {
      expect(mockApi.updateBrowserType).toHaveBeenCalled()
    })
    // Browser should NOT be saved to localStorage on failure
    expect(localStorage.getItem('selectedBrowser')).toBeNull()
  })

  it('offers only Chrome and Firefox in the browser dropdown', async () => {
    await renderOverview()

    const select = screen.getByTestId('overview-browser-select')
    const options = select.querySelectorAll('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveValue('chrome')
    expect(options[1]).toHaveValue('firefox')
  })

  it('offers All, Smoke, Regression and Custom run modes', async () => {
    await renderOverview()

    const select = screen.getByTestId('overview-run-mode-select')
    const values = Array.from(select.querySelectorAll('option')).map(
      (o) => (o as HTMLOptionElement).value
    )
    expect(values).toEqual(['all', 'smoke', 'regression', 'custom'])
    expect(screen.queryByTestId('overview-run-tag-input')).not.toBeInTheDocument()
  })

  it('reads the timeout and browser arguments back from the project config', async () => {
    mockApi.getProjectConfig.mockResolvedValueOnce({
      success: true,
      config: { timeout: 10, browser: 'chrome', browserArguments: ['no-sandbox'] }
    })
    await renderOverview()

    await waitFor(() => {
      expect(screen.getByLabelText('settings.timeout.label')).toHaveValue(10)
    })
    expect(screen.getByText('no-sandbox')).toBeInTheDocument()
  })

  it("shows the new browser's arguments after switching browsers", async () => {
    mockApi.getProjectConfig
      .mockResolvedValueOnce({
        success: true,
        config: { browser: 'chrome', browserArguments: ['no-sandbox'] }
      })
      .mockResolvedValueOnce({
        success: true,
        config: { browser: 'firefox', browserArguments: ['-private'] }
      })
    await renderOverview()
    await waitFor(() => expect(screen.getByText('no-sandbox')).toBeInTheDocument())

    fireEvent.change(screen.getByTestId('overview-browser-select'), {
      target: { value: 'firefox' }
    })

    await waitFor(() => expect(screen.getByText('-private')).toBeInTheDocument())
    expect(screen.queryByText('no-sandbox')).not.toBeInTheDocument()
  })

  it('shows a legacy saved browser as an extra option', async () => {
    mockApi.getProjectConfig.mockResolvedValueOnce({ success: true, config: { browser: 'safari' } })
    await renderOverview()

    const select = screen.getByTestId('overview-browser-select')
    await waitFor(() => expect(select).toHaveValue('safari'))
    expect(select.querySelectorAll('option')).toHaveLength(3)
  })

  it('does not allow a timeout edit before the config has loaded', async () => {
    mockApi.getProjectConfig.mockReturnValueOnce(new Promise(() => {}))
    await renderOverview()

    expect(screen.getByLabelText('settings.timeout.label')).toBeDisabled()
  })

  it('enables the timeout and browser args after a successful load', async () => {
    mockApi.getProjectConfig.mockResolvedValueOnce({ success: true, config: { timeout: 7 } })
    await renderOverview()

    await waitFor(() => expect(screen.getByLabelText('settings.timeout.label')).toBeEnabled())
    expect(screen.getByPlaceholderText('settings.browserOptions.placeholder')).toBeEnabled()
  })

  it('enables the timeout and browser args after a failed load and resets them', async () => {
    mockApi.getProjectConfig.mockRejectedValueOnce(new Error('boom'))
    await renderOverview()

    await waitFor(() => expect(screen.getByLabelText('settings.timeout.label')).toBeEnabled())
    expect(screen.getByPlaceholderText('settings.browserOptions.placeholder')).toBeEnabled()
    expect(screen.getByLabelText('settings.timeout.label')).toHaveValue(30)
  })

  it('ignores a stale browser-change re-fetch that resolves after a newer one', async () => {
    let resolveFirst: (v: unknown) => void = () => {}
    mockApi.getProjectConfig
      .mockResolvedValueOnce({ success: true, config: { browser: 'chrome', browserArguments: [] } })
      .mockImplementationOnce(() => new Promise((res) => (resolveFirst = res)))
      .mockResolvedValueOnce({
        success: true,
        config: { browser: 'chrome', browserArguments: ['latest-arg'] }
      })
    await renderOverview()
    const select = screen.getByTestId('overview-browser-select')

    fireEvent.change(select, { target: { value: 'firefox' } })
    await waitFor(() => expect(mockApi.getProjectConfig).toHaveBeenCalledTimes(2))
    fireEvent.change(select, { target: { value: 'chrome' } })
    await waitFor(() => expect(screen.getByText('latest-arg')).toBeInTheDocument())

    await act(async () => {
      resolveFirst({ success: true, config: { browserArguments: ['stale-arg'] } })
    })
    expect(screen.queryByText('stale-arg')).not.toBeInTheDocument()
    expect(screen.getByText('latest-arg')).toBeInTheDocument()
  })

  it('clears args and shows no update-failed toast when only the re-fetch fails', async () => {
    mockApi.getProjectConfig
      .mockResolvedValueOnce({
        success: true,
        config: { browser: 'chrome', browserArguments: ['no-sandbox'] }
      })
      .mockRejectedValueOnce(new Error('boom'))
    const errorSpy = vi.spyOn(toast, 'error')
    await renderOverview()
    await waitFor(() => expect(screen.getByText('no-sandbox')).toBeInTheDocument())

    fireEvent.change(screen.getByTestId('overview-browser-select'), {
      target: { value: 'firefox' }
    })

    await waitFor(() => expect(screen.queryByText('no-sandbox')).not.toBeInTheDocument())
    expect(errorSpy).not.toHaveBeenCalled()
  })

  describe('quick-record banner', (): void => {
    beforeEach(() => {
      mockApi.isQuickProject.mockResolvedValue(false)
      useRecorderStore.getState().resetForProject()
    })

    const renderOverview = async (): Promise<void> => {
      useProjectStore.setState({ projectPath: '/quick/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
    }

    it('is hidden for a regular project', async (): Promise<void> => {
      await renderOverview()
      expect(screen.queryByText('quickRecord.banner')).not.toBeInTheDocument()
    })

    it('shows for a quick project and re-activates the moved project after saving', async (): Promise<void> => {
      mockApi.isQuickProject.mockResolvedValue(true)
      mockApi.selectFolder.mockResolvedValue('/dest')
      mockApi.saveQuickProjectTo.mockResolvedValue({ success: true, projectPath: '/dest/proj' })
      await renderOverview()
      expect(screen.getByText('quickRecord.banner')).toBeInTheDocument()
      await act(async () => {
        fireEvent.click(screen.getByText('quickRecord.saveTo'))
      })
      expect(mockApi.saveQuickProjectTo).toHaveBeenCalledWith('/quick/project', '/dest')
      expect(useProjectStore.getState().projectPath).toBe('/dest/proj')
    })

    it('is disabled while recording and while a draft exists', async (): Promise<void> => {
      mockApi.isQuickProject.mockResolvedValue(true)
      await renderOverview()
      const button = screen.getByText('quickRecord.saveTo')
      expect(button).toBeEnabled()
      act(() => useRecorderStore.setState({ isRecording: true }))
      expect(button).toBeDisabled()
      act(() => useRecorderStore.setState({ isRecording: false }))
      expect(button).toBeEnabled()
      act(() => useRecorderStore.getState().startDraft('t', 'https://e.com'))
      // Nothing recorded yet: an empty draft is never saved, so there is nothing to lose
      expect(button).toBeEnabled()
      act(() =>
        useRecorderStore
          .getState()
          .updateActiveTest((p) =>
            p ? { ...p, steps: [{ id: 'c', kind: 'custom', code: 'x' }] } : null
          )
      )
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', 'quickRecord.stopFirst')
    })

    it('ignores a second click while a save is in flight', async (): Promise<void> => {
      mockApi.isQuickProject.mockResolvedValue(true)
      mockApi.selectFolder.mockResolvedValue('/dest')
      let finish: (v: unknown) => void = () => {}
      mockApi.saveQuickProjectTo.mockReturnValue(new Promise((r) => (finish = r)))
      await renderOverview()
      const button = screen.getByText('quickRecord.saveTo')
      await act(async () => {
        fireEvent.click(button)
      })
      await act(async () => {
        fireEvent.click(button)
      })
      expect(mockApi.saveQuickProjectTo).toHaveBeenCalledTimes(1)
      await act(async () => finish({ success: true, projectPath: '/dest/proj' }))
    })

    it('does nothing when the folder pick is cancelled', async (): Promise<void> => {
      mockApi.isQuickProject.mockResolvedValue(true)
      mockApi.selectFolder.mockResolvedValue(null)
      await renderOverview()
      await act(async () => {
        fireEvent.click(screen.getByText('quickRecord.saveTo'))
      })
      expect(mockApi.saveQuickProjectTo).not.toHaveBeenCalled()
      expect(useProjectStore.getState().projectPath).toBe('/quick/project')
    })
  })
})

describe('Overview wait settings', (): void => {
  const renderFiles = async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()
  }

  it('shows the implicit and explicit wait fields with the project values', async (): Promise<void> => {
    await renderFiles()
    expect(screen.getByLabelText('settings.recording.implicitWait.label')).toHaveValue(3)
    expect(screen.getByLabelText('settings.recording.explicitWait.label')).toHaveValue(15)
  })

  it('does not save an emptied wait field as 0', async (): Promise<void> => {
    await renderFiles()
    const input = screen.getByLabelText('settings.recording.implicitWait.label')
    fireEvent.change(input, { target: { value: '' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(mockApi.updateRecordingSettings).not.toHaveBeenCalledWith({ implicitWait: 0 })
  })

  it('saves a wait on blur once the settings have loaded', async (): Promise<void> => {
    await renderFiles()
    const input = screen.getByLabelText('settings.recording.implicitWait.label')
    fireEvent.change(input, { target: { value: '7' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(mockApi.updateRecordingSettings).toHaveBeenCalledWith({ implicitWait: 7 })

    const explicit = screen.getByLabelText('settings.recording.explicitWait.label')
    fireEvent.change(explicit, { target: { value: '20' } })
    await act(async () => {
      fireEvent.blur(explicit)
    })
    expect(mockApi.updateRecordingSettings).toHaveBeenCalledWith({ explicitWait: 20 })
  })

  it('does not save before the settings have loaded', async (): Promise<void> => {
    // The Tests tab's recording settings load them too: both stay pending
    const pending = new Promise(() => {})
    mockApi.getRecorderSettings.mockReturnValueOnce(pending).mockReturnValueOnce(pending)
    await renderFiles()
    const input = screen.getByLabelText('settings.recording.implicitWait.label')
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(mockApi.updateRecordingSettings).not.toHaveBeenCalled()
  })
})

describe('Overview live runs', (): void => {
  const renderOverview = async (): Promise<void> => {
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    await openFilesTab()
  }

  const failedRun = (): RunView => ({
    runId: 'r0',
    projectPath: '/fake/project',
    scope: { kind: 'all' },
    workers: 1,
    liveEvents: true,
    startedAt: '2026-01-01T00:00:00Z',
    phase: 'running',
    tests: {
      t1: {
        id: 't1',
        file: 'spec/login_spec.rb',
        line: 12,
        description: 'logs in',
        fullName: 'Login logs in',
        state: 'failed'
      }
    },
    order: ['t1'],
    output: [],
    outputSize: 0,
    outputTrimmed: false,
    finished: {
      status: 'failed',
      counts: { total: 1, passed: 0, failed: 1, pending: 0, skipped: 0, quarantined: 0 },
      exitCode: 1,
      finishedAt: '2026-01-01T00:01:00Z'
    }
  })

  const scopeSent = (): unknown => mockApi.startRun.mock.calls[0][0].scope

  it('starts a live run of every test from Run Tests', async () => {
    await renderOverview()
    await act(async () => {
      fireEvent.click(screen.getByTestId('run-tests'))
    })
    expect(mockApi.startRun).toHaveBeenCalledTimes(1)
    expect(scopeSent()).toEqual({ kind: 'all' })
    expect(useRunStore.getState().origin).toEqual({
      route: '/overview',
      label: 'run.originProject'
    })
  })

  it('runs the smoke tag when the run mode is Smoke', async () => {
    await renderOverview()
    fireEvent.change(screen.getByTestId('overview-run-mode-select'), {
      target: { value: 'smoke' }
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('run-tests'))
    })
    expect(scopeSent()).toEqual({ kind: 'tags', tags: ['smoke'] })
  })

  it('shows a tag input when the run mode is Custom', async () => {
    await renderOverview()
    expect(screen.queryByTestId('overview-run-tag-input')).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('overview-run-mode-select'), {
      target: { value: 'custom' }
    })
    expect(screen.getByTestId('overview-run-tag-input')).toBeInTheDocument()
    // Empty is not runnable, and says why
    expect(screen.getByTestId('run-tests')).toBeDisabled()
    expect(screen.getByTestId('run-tests')).toHaveAttribute(
      'data-disabled-reason',
      'overview.settings.customTagEmpty'
    )
  })

  it('disables Run and explains an invalid custom tag', async () => {
    await renderOverview()
    fireEvent.change(screen.getByTestId('overview-run-mode-select'), {
      target: { value: 'custom' }
    })
    fireEvent.change(screen.getByTestId('overview-run-tag-input'), {
      target: { value: '9Bad-Tag' }
    })
    // The raw value is kept; CSS shows it lower-case
    expect(screen.getByTestId('overview-run-tag-input')).toHaveValue('9Bad-Tag')
    expect(screen.getByText('overview.settings.customTagInvalid')).toBeInTheDocument()
    expect(screen.getByTestId('run-tests')).toBeDisabled()
    expect(screen.getByTestId('run-tests')).toHaveAttribute(
      'data-disabled-reason',
      'overview.settings.customTagInvalid'
    )
    expect(mockApi.startRun).not.toHaveBeenCalled()
  })

  it('runs the typed custom tag', async () => {
    await renderOverview()
    fireEvent.change(screen.getByTestId('overview-run-mode-select'), {
      target: { value: 'custom' }
    })
    fireEvent.change(screen.getByTestId('overview-run-tag-input'), { target: { value: 'Nightly' } })
    expect(screen.queryByText('overview.settings.customTagInvalid')).not.toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByTestId('run-tests'))
    })
    expect(scopeSent()).toEqual({ kind: 'tags', tags: ['nightly'] })
  })

  it('sends the recommended workers when Run in parallel is on', async () => {
    await renderOverview()
    await act(async () => {
      fireEvent.click(screen.getByTestId('overview-parallel-toggle'))
    })
    await act(async () => {
      fireEvent.click(screen.getByTestId('run-tests'))
    })
    expect(mockApi.startRun.mock.calls[0][0].workers).toBe(2)
  })

  it('keeps the parallel choice and workers in More options', async () => {
    await renderOverview()
    await act(async () => {
      fireEvent.click(screen.getByTestId('overview-parallel-toggle'))
    })
    fireEvent.click(screen.getByTestId('overview-more-options'))
    const workers = screen.getByTestId('overview-workers-input')
    expect(workers).toHaveAttribute('max', '8')
    expect(workers).toHaveAttribute('placeholder', '2')
    fireEvent.change(workers, { target: { value: '3' } })
    fireEvent.click(screen.getByTestId('overview-quarantined-fails-toggle'))
    expect(JSON.parse(localStorage.getItem('raider.runSettings:/fake/project') as string)).toEqual({
      parallel: true,
      workers: 3,
      quarantinedFails: true,
      reuseLogins: true
    })
  })

  it('persists the reuse logins toggle and disables fresh login while off', async () => {
    await renderOverview()
    fireEvent.click(screen.getByTestId('overview-more-options'))
    expect(screen.getByTestId('overview-fresh-login')).toBeEnabled()
    fireEvent.click(screen.getByTestId('overview-reuse-logins'))
    expect(
      JSON.parse(localStorage.getItem('raider.runSettings:/fake/project') as string).reuseLogins
    ).toBe(false)
    expect(screen.getByTestId('overview-fresh-login')).toBeDisabled()
  })

  it('Run in parallel has a tooltip', async () => {
    await renderOverview()
    fireEvent.focus(screen.getByTestId('overview-parallel-toggle'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('tooltips.files.parallel')
  })

  it('sends loginState refresh when fresh login is checked', async () => {
    await renderOverview()
    fireEvent.click(screen.getByTestId('overview-more-options'))
    fireEvent.click(screen.getByTestId('overview-fresh-login'))
    await act(async () => {
      fireEvent.click(screen.getByTestId('run-tests'))
    })
    expect(mockApi.startRun.mock.calls[0][0].loginState).toBe('refresh')
  })

  it('re-runs the failed tests of the last run by location', async () => {
    useRunStore.setState({ run: failedRun(), origin: null, isActive: false })
    await renderOverview()
    const rerun = screen.getByTestId('overview-rerun-failed-btn')
    expect(rerun).toBeEnabled()
    expect(rerun).toHaveAttribute('title', 'run.rerunSerial')
    await act(async () => {
      fireEvent.click(rerun)
    })
    expect(scopeSent()).toEqual({ kind: 'locations', locations: ['spec/login_spec.rb:12'] })
  })

  it('re-runs the last results after a cancelled run that recorded no failures', async () => {
    const cancelled = failedRun()
    useRunStore.setState({
      run: {
        ...cancelled,
        tests: {},
        order: [],
        finished: {
          ...cancelled.finished!,
          status: 'cancelled',
          counts: { ...cancelled.finished!.counts, total: 0, failed: 0 }
        }
      },
      origin: null,
      isActive: false
    })
    mockApi.readDirectory.mockImplementation(async (dir: string) =>
      dir === '/fake/project/raider-results'
        ? [{ name: 'run.json', type: 'file', path: '/fake/project/raider-results/run.json' }]
        : []
    )
    mockApi.readResults.mockImplementation(async (path: string) =>
      path === '/fake/project/raider-results/run.json'
        ? {
            success: true,
            data: JSON.stringify({
              results: [
                {
                  full_name: 'Cart: adds',
                  status: 'failed',
                  file_path: './spec/cart_spec.rb',
                  line_number: 7,
                  attachments: []
                }
              ]
            })
          }
        : { success: true, data: '' }
    )
    try {
      await renderOverview()
      const rerun = screen.getByTestId('overview-rerun-failed-btn')
      await waitFor(() => expect(rerun).toBeEnabled())
      await act(async () => {
        fireEvent.click(rerun)
      })
      expect(scopeSent()).toEqual({ kind: 'locations', locations: ['spec/cart_spec.rb:7'] })
    } finally {
      mockApi.readDirectory.mockResolvedValue([])
      mockApi.readFile.mockResolvedValue({ success: true, data: '' })
    }
  })

  it('disables Re-run failed when nothing failed', async () => {
    await renderOverview()
    const rerun = screen.getByTestId('overview-rerun-failed-btn')
    expect(rerun).toBeDisabled()
    expect(rerun).toHaveAttribute('title', 'run.nothingFailed')
  })

  it('disables the run buttons while a run is active', async () => {
    useRunStore.setState({
      run: { ...failedRun(), finished: null },
      origin: { route: '/overview', label: 'run.originProject' },
      isActive: true
    })
    await renderOverview()
    expect(screen.getByTestId('run-tests')).toBeDisabled()
    expect(screen.getByTestId('overview-rerun-failed-btn')).toBeDisabled()
  })

  it('disables the run buttons while the recorder is running a test', async () => {
    useRunStore.setState({ run: failedRun(), origin: null, isActive: false })
    useRecorderStore.setState({ isRunning: true })
    await renderOverview()
    expect(screen.getByTestId('run-tests')).toBeDisabled()
    expect(screen.getByTestId('overview-rerun-failed-btn')).toBeDisabled()
  })

  it('shows the run panel above every tab', async () => {
    useRunStore.setState({
      run: { ...failedRun(), finished: null },
      origin: { route: '/overview', label: 'run.originProject' },
      isActive: true
    })
    useProjectStore.setState({ projectPath: '/fake/project', files: [] })
    await act(async () => {
      render(
        <MemoryRouter>
          <Overview />
        </MemoryRouter>
      )
    })
    expect(screen.getByTestId('run-panel')).toBeInTheDocument()
    fireEvent.click(screen.getByText('overview.tabs.dashboard'))
    expect(screen.getByTestId('run-panel')).toBeInTheDocument()
  })

  it("the Tests list's Schedule… opens the Schedules dialog with the ticked tests", async () => {
    mockApi.listProjectTests.mockResolvedValue([
      { name: 'Login', file: 'spec/login_spec.rb', ownership: 'code', tags: [] }
    ])
    mockApi.schedulesStatus.mockResolvedValueOnce({
      supported: true,
      version: '4.2.0',
      needsInstall: false,
      needsRun: false,
      oldSchedules: false,
      platform: 'darwin'
    })
    const listSchedules = vi.fn().mockResolvedValue({ notice: null, schedules: [] })
    ;(window.api as unknown as Record<string, unknown>).listSchedules = listSchedules
    try {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter initialEntries={['/overview']}>
            <Overview />
          </MemoryRouter>
        )
      })
      fireEvent.click(await screen.findByRole('button', { name: 'tests.select' }))
      fireEvent.click(await screen.findByRole('checkbox', { name: 'tests.tick' }))
      fireEvent.click(screen.getByRole('button', { name: 'tests.scheduleTicked' }))
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent('schedules.scheduleModal.title')
      expect(screen.getByTestId('schedule-files')).toHaveTextContent('spec/login_spec.rb')
      // A phone's tests can't be scheduled
      act(() => useProjectStore.setState({ layout: mobileLayout }))
      expect(screen.queryByRole('button', { name: 'tests.scheduleTicked' })).toBeNull()
    } finally {
      delete (window.api as unknown as Record<string, unknown>).listSchedules
      mockApi.listProjectTests.mockResolvedValue([])
    }
  })

  it('offers no Schedule… in the Tests list when ruby_raider is older than 4.2', async () => {
    mockApi.listProjectTests.mockResolvedValue([
      { name: 'Login', file: 'spec/login_spec.rb', ownership: 'code', tags: [] }
    ])
    try {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter initialEntries={['/overview']}>
            <Overview />
          </MemoryRouter>
        )
      })
      fireEvent.click(await screen.findByRole('button', { name: 'tests.select' }))
      expect(screen.getByRole('button', { name: 'tests.runTicked' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'tests.scheduleTicked' })).toBeNull()
      expect(screen.getByText('schedules.panel.needsUpdate')).toBeInTheDocument()
    } finally {
      mockApi.listProjectTests.mockResolvedValue([])
    }
  })

  it("shows a tagged run started on the Tests tab in Overview's panel", async () => {
    mockApi.listProjectTests.mockResolvedValue([
      {
        name: 'Login',
        file: 'spec/login_spec.rb',
        testId: 't1',
        ownership: 'recorded',
        tags: ['smoke']
      }
    ])
    try {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter initialEntries={['/overview']}>
            <Overview />
          </MemoryRouter>
        )
      })
      const select = await screen.findByTestId('tag-filter')
      await waitFor(() => expect(select.querySelectorAll('option')).toHaveLength(2))
      fireEvent.change(select, { target: { value: 'smoke' } })
      fireEvent.click(screen.getByRole('button', { name: 'tests.moreMenu.actions' }))
      await act(async () => {
        fireEvent.click(screen.getByRole('menuitem', { name: 'tests.moreMenu.runTagged' }))
      })
      await waitFor(() => expect(mockApi.startRun).toHaveBeenCalledTimes(1))
      expect(useRunStore.getState().origin).toEqual({
        route: '/overview',
        label: 'run.originTagged'
      })
      // Main reports the run started
      act(() =>
        useRunStore.setState({
          run: { ...failedRun(), scope: { kind: 'tags', tags: ['smoke'] } },
          isActive: false
        })
      )
      expect(screen.getByTestId('run-panel')).toBeInTheDocument()
    } finally {
      mockApi.listProjectTests.mockResolvedValue([])
    }
  })

  describe('inline editor saving (D3)', () => {
    const renderFiles = async (): Promise<void> => {
      mockApi.readFile.mockResolvedValue({ success: true, data: 'original' })
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      await openFilesTab()
    }
    const openFile = async (name: string): Promise<void> => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
    }
    const type = (text: string): void => {
      fireEvent.change(screen.getByTestId('editor'), { target: { value: text } })
    }
    const saveButton = (): HTMLElement => screen.getByRole('button', { name: 'editor.saveButton' })

    it('the tree shows the dot once the open file is edited', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      const dirtyPath = (): string | null =>
        screen.getByTestId('folder').getAttribute('data-dirty-path')
      expect(dirtyPath()).toBe('')
      type('changed')
      expect(dirtyPath()).toBe('/fake/project/spec/a_spec.rb')
      await act(async () => {
        fireEvent.click(saveButton())
      })
      await waitFor(() => expect(dirtyPath()).toBe(''))
    })

    it('has a Save button that wakes up once the file is edited', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      expect(saveButton()).toBeDisabled()
      type('changed')
      expect(saveButton()).toBeEnabled()
      expect(screen.getByText('editor.status.unsaved')).toBeInTheDocument()
      await act(async () => {
        fireEvent.click(saveButton())
      })
      expect(mockApi.editFile).toHaveBeenCalledWith('/fake/project/spec/a_spec.rb', 'changed')
      await waitFor(() => expect(saveButton()).toBeDisabled())
    })

    it('tells the window which file is open and whether it is dirty', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      expect(useTitleStore.getState().document).toEqual({ name: 'a_spec.rb', edited: false })
      type('changed')
      expect(useTitleStore.getState().document).toEqual({ name: 'a_spec.rb', edited: true })
      await act(async () => {
        fireEvent.click(saveButton())
      })
      await waitFor(() =>
        expect(useTitleStore.getState().document).toEqual({ name: 'a_spec.rb', edited: false })
      )
    })

    it('names the window after the open file only on the Files tab', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      expect(useTitleStore.getState().document).toEqual({ name: 'a_spec.rb', edited: false })
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.tests'))
      })
      expect(useTitleStore.getState().document).toBeNull()
      // A Test page that unmounts clears the title; the Files tab sets it again
      act(() => useTitleStore.getState().setDocument(null))
      await openFilesTab()
      expect(useTitleStore.getState().document).toEqual({ name: 'a_spec.rb', edited: false })
    })

    it('keeps the edited state while the unsaved dialog is up', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.tests'))
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(useTitleStore.getState().document?.edited).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.cancel' }))
      expect(useTitleStore.getState().document?.edited).toBe(true)
    })

    it('asks before opening another file over unsaved changes; Cancel keeps the edit', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await openFile('b_spec.rb')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.cancel' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(mockApi.readFile).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('editor')).toHaveValue('changed')
    })

    it("Don't save opens the other file without writing", async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await openFile('b_spec.rb')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.discard' }))
      })
      expect(mockApi.editFile).not.toHaveBeenCalled()
      expect(mockApi.readFile).toHaveBeenLastCalledWith('/fake/project/spec/b_spec.rb')
    })

    it('Save writes the first file and then opens the other', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await openFile('b_spec.rb')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.save' }))
      })
      expect(mockApi.editFile).toHaveBeenCalledWith('/fake/project/spec/a_spec.rb', 'changed')
      await waitFor(() =>
        expect(mockApi.readFile).toHaveBeenLastCalledWith('/fake/project/spec/b_spec.rb')
      )
    })

    it('asks before switching tabs over unsaved changes; Cancel stays with the edit (R1)', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.tests'))
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.cancel' }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByTestId('editor')).toHaveValue('changed')
      expect(screen.getByText('editor.status.unsaved')).toBeInTheDocument()
    })

    it("Don't save switches tabs and drops the edit", async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.dashboard'))
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.discard' }))
      })
      expect(mockApi.editFile).not.toHaveBeenCalled()
      expect(screen.queryByTestId('editor')).not.toBeInTheDocument()
      await openFilesTab()
      expect(screen.getByTestId('editor')).toHaveValue('original')
      expect(screen.queryByText('editor.status.unsaved')).not.toBeInTheDocument()
    })

    it('Save writes the file and then switches tabs', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.dashboard'))
      })
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.save' }))
      })
      expect(mockApi.editFile).toHaveBeenCalledWith('/fake/project/spec/a_spec.rb', 'changed')
      await waitFor(() => expect(screen.queryByTestId('editor')).not.toBeInTheDocument())
    })

    it('clicking the Files tab again with an unsaved edit does not ask', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await openFilesTab()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByTestId('editor')).toHaveValue('changed')
    })

    it('switches tabs at once when the file is saved', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.dashboard'))
      })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByTestId('editor')).not.toBeInTheDocument()
    })

    it('keeps the dialog up until the save before leaving has finished', async () => {
      let finish: (v: { success: boolean }) => void = () => {}
      mockApi.editFile.mockReturnValue(new Promise((r) => (finish = r)))
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await openFile('b_spec.rb')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.save' }))
      })
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      expect(mockApi.readFile).toHaveBeenCalledTimes(1)
      await act(async () => finish({ success: true }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await waitFor(() =>
        expect(mockApi.readFile).toHaveBeenLastCalledWith('/fake/project/spec/b_spec.rb')
      )
    })

    it('two saves in one tick write once, from the keyboard and the menu alike', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.keyDown(window, { key: 's', metaKey: true })
        dispatchMenuCommand('save')
        dispatchMenuCommand('save')
      })
      expect(mockApi.editFile).toHaveBeenCalledTimes(1)
    })

    it('a link to the test that was open last leaves the Dashboard, each time', async () => {
      const route = '/overview/tests/id:t1'
      await act(async () => {
        render(
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path="/overview/tests/:testKey" element={<Overview />} />
            </Routes>
            <Link to={route}>fix-in-test</Link>
          </MemoryRouter>
        )
      })
      const tab = (name: string): HTMLElement => screen.getByText(`overview.tabs.${name}`)
      for (let i = 0; i < 2; i++) {
        await act(async () => void fireEvent.click(tab('dashboard')))
        expect(tab('dashboard').className).toContain('border-ruby')
        await act(async () => void fireEvent.click(screen.getByText('fix-in-test')))
        expect(tab('tests').className).toContain('border-ruby')
      }
    })

    describe('the new test route (menu New test)', () => {
      // useNavigate is mocked in this file; a link changes the route for real
      const GoNewTest = (): JSX.Element => <Link to="/overview/tests/new">go-new-test</Link>
      const renderWithGo = async (): Promise<void> => {
        mockApi.readFile.mockResolvedValue({ success: true, data: 'original' })
        useProjectStore.setState({ projectPath: '/fake/project', files: [] })
        // The new test form listens for the recorder
        Object.assign(mockApi, {
          onAddAssertionStep: vi.fn(() => vi.fn()),
          onNewRecordedStep: vi.fn(() => vi.fn()),
          onNewTraceStep: vi.fn(() => vi.fn()),
          onRecordingStarted: vi.fn(() => vi.fn()),
          onRecordingStopped: vi.fn(() => vi.fn()),
          onReplayFailed: vi.fn(() => vi.fn()),
          onMobileEvent: vi.fn(() => vi.fn()),
          onRecorderPicked: vi.fn(() => vi.fn()),
          setRecordingState: vi.fn(),
          setMenuRecording: vi.fn(),
          onFlushRecording: vi.fn(() => vi.fn()),
          flushRecordingDone: vi.fn()
        })
        await act(async () => {
          render(
            <MemoryRouter>
              <Overview />
              <GoNewTest />
            </MemoryRouter>
          )
        })
        await openFilesTab()
      }

      it('leaves the Files tab for the Tests tab', async () => {
        await renderWithGo()
        await openFile('a_spec.rb')
        expect(screen.getByTestId('editor')).toBeInTheDocument()
        await act(async () => {
          fireEvent.click(screen.getByText('go-new-test'))
        })
        expect(screen.queryByTestId('editor')).not.toBeInTheDocument()
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

      it('asks first over a dirty file; Cancel stays on the Files tab with the edit', async () => {
        await renderWithGo()
        await openFile('a_spec.rb')
        type('changed')
        await act(async () => {
          fireEvent.click(screen.getByText('go-new-test'))
        })
        expect(screen.getByRole('dialog')).toBeInTheDocument()
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.cancel' }))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        expect(screen.getByTestId('editor')).toHaveValue('changed')
      })

      it('asks again on the next New test after Cancel, at the same URL', async () => {
        await renderWithGo()
        await openFile('a_spec.rb')
        type('changed')
        await act(async () => {
          fireEvent.click(screen.getByText('go-new-test'))
        })
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.cancel' }))
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        await act(async () => {
          fireEvent.click(screen.getByText('go-new-test'))
        })
        expect(screen.getByRole('dialog')).toBeInTheDocument()
      })
    })

    it('ignores Cmd+S while another tab is showing', async () => {
      await renderFiles()
      await openFile('a_spec.rb')
      type('changed')
      await act(async () => {
        fireEvent.click(screen.getByText('overview.tabs.tests'))
      })
      // The tab switch asks first (R1); leaving without saving lands on the Tests tab
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'editor.unsaved.discard' }))
      })
      fireEvent.keyDown(window, { key: 's', metaKey: true })
      expect(mockApi.editFile).not.toHaveBeenCalled()
    })
  })

  describe('settings feedback (D6)', () => {
    it('rejects a base URL that is not a web address, inline, without saving', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: 'not a url' } })
      fireEvent.blur(urlInput)
      expect(screen.getByRole('alert')).toHaveTextContent('overview.settings.urlInvalid')
      expect(urlInput).toHaveAttribute('aria-invalid', 'true')
      expect(mockApi.updateBrowserUrl).not.toHaveBeenCalled()
      expect(localStorage.getItem('browserUrl')).toBeNull()
    })

    it('rejects an address without http or https', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: 'ftp://files.test' } })
      fireEvent.keyDown(urlInput, { key: 'Enter' })
      expect(screen.getByRole('alert')).toHaveTextContent('overview.settings.urlInvalid')
      expect(mockApi.updateBrowserUrl).not.toHaveBeenCalled()
    })

    it('says Saved next to the settings instead of a toast once the URL is written', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: 'https://ok.test' } })
      fireEvent.blur(urlInput)
      await waitFor(() => expect(mockApi.updateBrowserUrl).toHaveBeenCalled())
      expect(await screen.findByRole('status')).toHaveTextContent('overview.settings.saved')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('clears the error once a good address is saved', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: 'nope' } })
      fireEvent.blur(urlInput)
      expect(screen.getByRole('alert')).toBeInTheDocument()
      fireEvent.change(urlInput, { target: { value: 'https://ok.test' } })
      fireEvent.blur(urlInput)
      await waitFor(() => expect(mockApi.updateBrowserUrl).toHaveBeenCalled())
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('does not write the address again when nothing changed', async () => {
      localStorage.setItem('browserUrl', 'https://same.test')
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      expect(urlInput).toHaveValue('https://same.test')
      fireEvent.blur(urlInput)
      fireEvent.keyDown(urlInput, { key: 'Enter' })
      await act(async () => {})
      expect(mockApi.updateBrowserUrl).not.toHaveBeenCalled()
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })

    it('trims the address before writing it', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: '  https://ok.test ' } })
      fireEvent.blur(urlInput)
      await waitFor(() =>
        expect(mockApi.updateBrowserUrl).toHaveBeenCalledWith('/fake/project', 'https://ok.test')
      )
      expect(localStorage.getItem('browserUrl')).toBe('https://ok.test')
    })

    it('drops the error as soon as the field changes', async () => {
      await renderOverview()
      const urlInput = screen.getByTestId('overview-url-input')
      fireEvent.change(urlInput, { target: { value: 'nope' } })
      fireEvent.blur(urlInput)
      expect(screen.getByRole('alert')).toBeInTheDocument()
      fireEvent.change(urlInput, { target: { value: '' } })
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      fireEvent.blur(urlInput)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('says Saved after the headless switch is written', async () => {
      await renderOverview()
      fireEvent.click(screen.getByTestId('overview-headless-toggle'))
      await waitFor(() => expect(mockApi.updateHeadlessMode).toHaveBeenCalled())
      expect(await screen.findByRole('status')).toHaveTextContent('overview.settings.saved')
    })
  })

  describe('menu bar commands on the Files tab (D11)', () => {
    it('Run from the menu unfolds folded settings to show a missing custom tag', async () => {
      localStorage.setItem('filesSettingsCollapsed', '1')
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      await openFilesTab()
      fireEvent.change(screen.getByTestId('overview-run-mode-select'), {
        target: { value: 'custom' }
      })
      const start = vi.fn()
      useRunStore.setState({ start } as never)
      act(() => dispatchMenuCommand('run'))
      expect(start).not.toHaveBeenCalled()
      expect(screen.getByTestId('overview-run-tag-input')).toBeVisible()
      expect(screen.getByTestId('overview-settings-toggle')).toHaveAttribute('aria-expanded', 'true')
    })

    it('shows a bad address on the header while the settings are folded', async () => {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      await openFilesTab()
      const input = screen.getByTestId('overview-url-input')
      fireEvent.change(input, { target: { value: 'not a url' } })
      await act(async () => {
        fireEvent.blur(input)
      })
      fireEvent.click(screen.getByTestId('overview-settings-toggle'))
      expect(screen.getByTestId('overview-settings-folded-error')).toBeInTheDocument()
    })

    it('Run from the menu runs the project tests while the Files tab is showing', async () => {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      await openFilesTab()
      const start = vi.fn()
      useRunStore.setState({ start } as never)
      act(() => dispatchMenuCommand('run'))
      expect(start).toHaveBeenCalledTimes(1)
    })

    it('leaves Run to the Tests tab when that tab is showing', async () => {
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      const start = vi.fn()
      useRunStore.setState({ start } as never)
      act(() => dispatchMenuCommand('run'))
      expect(start).not.toHaveBeenCalled()
    })

    it('Save from the menu writes the open file only when it has changes', async () => {
      mockApi.readFile.mockResolvedValue({ success: true, data: 'original' })
      useProjectStore.setState({ projectPath: '/fake/project', files: [] })
      await act(async () => {
        render(
          <MemoryRouter>
            <Overview />
          </MemoryRouter>
        )
      })
      await openFilesTab()
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'a_spec.rb' }))
      })
      await act(async () => {
        dispatchMenuCommand('save')
      })
      expect(mockApi.editFile).not.toHaveBeenCalled()
      fireEvent.change(screen.getByTestId('editor'), { target: { value: 'changed' } })
      await act(async () => {
        dispatchMenuCommand('save')
      })
      expect(mockApi.editFile).toHaveBeenCalledWith('/fake/project/spec/a_spec.rb', 'changed')
    })
  })
})
