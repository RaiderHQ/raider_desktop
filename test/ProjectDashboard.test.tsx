import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'
import { vi } from 'vitest'
import toast from 'react-hot-toast'
import ProjectDashboard from '@components/ProjectDashboard'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore } from '@foundation/Stores/runStore'
import type { RunView } from '@foundation/run/runModel'

const t = (key: string): string => key
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string) => string } => ({ t })
}))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn() } }))
vi.mock('@components/PieChartWidget', () => ({
  default: (props: {
    passed: number
    failed: number
    skipped: number
    quarantined?: number
  }): JSX.Element => (
    <div data-testid="pie">{`${props.passed}|${props.failed}|${props.skipped}|${props.quarantined ?? 0}`}</div>
  )
}))
vi.mock('@components/TestResultCard', () => ({
  default: ({
    name,
    status,
    video,
    failure
  }: {
    name: string
    status: string
    video?: string
    failure?: unknown
  }): JSX.Element => (
    <div data-testid="row" data-video={video} data-failure={failure ? 'yes' : 'no'}>{`${name}|${status}`}</div>
  )
}))

describe('ProjectDashboard with raider-results', () => {
  it('renders rows from a raider-results fixture without touching allure-results', async () => {
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn().mockResolvedValue([])
    } as unknown as typeof window.api
    useProjectStore.setState({ projectPath: '/proj' })
    const run = JSON.stringify({
      results: [
        { full_name: 'Login: ok', status: 'passed', attachments: [] },
        {
          full_name: 'Login: bad',
          status: 'failed',
          failure: { message: 'boom', backtrace: [] },
          attachments: []
        }
      ]
    })
    const readDirectory = vi.fn(async (dir: string) => {
      if (dir === '/proj/raider-results')
        return [
          {
            name: 'run.json',
            type: 'file',
            isDirectory: false,
            path: '/proj/raider-results/run.json'
          }
        ]
      throw new Error('ENOENT')
    })
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory,
      readResults: vi.fn(async () => ({ success: true, data: run }))
    } as unknown as typeof window.api

    render(<ProjectDashboard />)

    await waitFor(() => expect(screen.getAllByTestId('row')).toHaveLength(2))
    expect(screen.getByText('Login: ok|passed')).toBeInTheDocument()
    expect(screen.getByText('Login: bad|failed')).toBeInTheDocument()
    expect(readDirectory).not.toHaveBeenCalledWith('/proj/allure-results')
    expect(screen.getByText('Login: bad|failed')).toHaveAttribute('data-failure', 'yes')
    expect(screen.getByText('Login: ok|passed')).toHaveAttribute('data-failure', 'no')
  })
})

describe('ProjectDashboard video threading', () => {
  it('passes the absolute video path from run.json to the result card', async () => {
    useProjectStore.setState({ projectPath: '/proj' })
    const run = JSON.stringify({
      results: [
        {
          full_name: 'Login: bad',
          status: 'failed',
          attachments: [
            { content_type: 'video/webm', path: 'attachments/0-video.webm' }
          ]
        }
      ]
    })
    window.api = {
      readDirectory: vi.fn(async (dir: string) => {
        if (dir === '/proj/raider-results')
          return [
            { name: 'run.json', type: 'file', isDirectory: false, path: '/proj/raider-results/run.json' }
          ]
        throw new Error('ENOENT')
      }),
      readResults: vi.fn(async () => ({ success: true, data: run })),
      reportExists: vi.fn(async () => false)
    } as unknown as typeof window.api

    render(<ProjectDashboard />)

    const row = await screen.findByTestId('row')
    expect(row).toHaveAttribute('data-video', '/proj/raider-results/attachments/0-video.webm')
  })
})

describe('ProjectDashboard Open report button', () => {
  const setup = (exists: boolean): { openReport: ReturnType<typeof vi.fn> } => {
    useProjectStore.setState({ projectPath: '/proj' })
    const openReport = vi.fn(async () => ({ success: true }))
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn(async () => {
        throw new Error('ENOENT')
      }),
      readResults: vi.fn(),
      reportExists: vi.fn(async () => exists),
      openReport
    } as unknown as typeof window.api
    return { openReport }
  }

  it('is disabled when there is no report', async () => {
    setup(false)
    render(<ProjectDashboard />)
    const button = await screen.findByRole('button', { name: 'dashboard.openReport' })
    await waitFor(() => expect(button).toBeDisabled())
  })

  it('opens the report for the current project', async () => {
    const { openReport } = setup(true)
    render(<ProjectDashboard />)
    const button = await screen.findByRole('button', { name: 'dashboard.openReport' })
    await waitFor(() => expect(button).toBeEnabled())
    button.click()
    await waitFor(() => expect(openReport).toHaveBeenCalledWith('/proj'))
  })

  it('never reads allure-results', async () => {
    setup(false)
    render(<ProjectDashboard />)
    await screen.findByRole('button', { name: 'dashboard.openReport' })
    await waitFor(() => expect(window.api.reportExists).toHaveBeenCalled())
    expect(window.api.readDirectory).not.toHaveBeenCalledWith('/proj/allure-results')
  })

  it('enables the button after hovering once the report appears', async () => {
    setup(false)
    const reportExists = window.api.reportExists as ReturnType<typeof vi.fn>
    render(<ProjectDashboard />)
    const button = await screen.findByRole('button', { name: 'dashboard.openReport' })
    await waitFor(() => expect(reportExists).toHaveBeenCalledTimes(1))
    expect(button).toBeDisabled()
    reportExists.mockResolvedValue(true)
    fireEvent.mouseEnter(button.parentElement as HTMLElement)
    await waitFor(() => expect(button).toBeEnabled())
  })

  it('shows an error toast when opening fails', async () => {
    const { openReport } = setup(true)
    openReport.mockResolvedValue({ success: false, error: 'boom' })
    render(<ProjectDashboard />)
    const button = await screen.findByRole('button', { name: 'dashboard.openReport' })
    await waitFor(() => expect(button).toBeEnabled())
    button.click()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('dashboard.error.openReport: boom')
    )
  })
})

describe('ProjectDashboard empty state', () => {
  it('the empty state links to how runs work', async () => {
    useRunStore.setState({ run: null, origin: null, isActive: false })
    useProjectStore.setState({ projectPath: '/proj' })
    const openDocs = vi.fn().mockResolvedValue({ success: true })
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      reportExists: vi.fn().mockResolvedValue(false),
      readDirectory: vi.fn().mockResolvedValue([]),
      openDocs
    } as unknown as typeof window.api
    render(<ProjectDashboard />)
    fireEvent.click(await screen.findByText('docs.howRunsWork'))
    expect(openDocs).toHaveBeenCalledWith('docs.running')
  })
})

describe('ProjectDashboard with quarantined results', () => {
  it('counts quarantined separately and lists them in their own section', async () => {
    useProjectStore.setState({ projectPath: '/proj' })
    const run = JSON.stringify({
      schema_version: 2,
      results: [
        { full_name: 'Login: ok', status: 'passed', attachments: [] },
        { full_name: 'Login: bad', status: 'failed', failure: { message: 'boom' }, attachments: [] },
        { full_name: 'Login: flaky', status: 'quarantined', failure: { message: 'timeout' }, attachments: [] }
      ]
    })
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn(async (dir: string) => {
        if (dir === '/proj/raider-results')
          return [
            { name: 'run.json', type: 'file', isDirectory: false, path: '/proj/raider-results/run.json' }
          ]
        throw new Error('ENOENT')
      }),
      readResults: vi.fn(async () => ({ success: true, data: run })),
      reportExists: vi.fn(async () => false)
    } as unknown as typeof window.api

    render(<ProjectDashboard />)

    await waitFor(() => expect(screen.getAllByTestId('row')).toHaveLength(3))
    expect(screen.getByTestId('pie')).toHaveTextContent('1|1|0|1')
    expect(screen.getByText('Login: flaky|quarantined')).toBeInTheDocument()
    expect(screen.getAllByText('dashboard.quarantined')).toHaveLength(2)
  })
})

describe('ProjectDashboard after a live run', () => {
  const finishedRun = (projectPath: string, finishedAt: string): RunView => ({
    runId: finishedAt,
    projectPath,
    scope: { kind: 'all' },
    workers: 1,
    liveEvents: true,
    startedAt: '2026-01-01T00:00:00Z',
    phase: 'running',
    tests: {},
    order: [],
    output: [],
    outputSize: 0,
    outputTrimmed: false,
    finished: {
      status: 'passed',
      counts: { total: 0, passed: 0, failed: 0, quarantined: 0, pending: 0, skipped: 0 },
      exitCode: 0,
      finishedAt
    }
  })

  const resultsReads = (readDirectory: ReturnType<typeof vi.fn>): number =>
    readDirectory.mock.calls.filter(([dir]) => dir === '/proj/raider-results').length

  const setup = async (): Promise<ReturnType<typeof vi.fn>> => {
    useRunStore.setState({ run: null, origin: null, isActive: false, scheduledRunAt: null })
    useProjectStore.setState({ projectPath: '/proj' })
    const readDirectory = vi.fn().mockResolvedValue([])
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      reportExists: vi.fn().mockResolvedValue(false),
      readDirectory
    } as unknown as typeof window.api
    render(<ProjectDashboard />)
    await waitFor(() => expect(resultsReads(readDirectory)).toBe(1))
    return readDirectory
  }

  it('reloads the results when a run of the open project finishes', async () => {
    const readDirectory = await setup()
    act(() => {
      useRunStore.setState({ run: finishedRun('/proj', '2026-01-01T00:01:00Z') })
    })
    await waitFor(() => expect(resultsReads(readDirectory)).toBe(2))
  })

  it('ignores a run of another project finishing', async () => {
    const readDirectory = await setup()
    act(() => {
      useRunStore.setState({ run: finishedRun('/other', '2026-01-01T00:01:00Z') })
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(resultsReads(readDirectory)).toBe(1)
  })

  it('reloads the results when a scheduled run of the open project finishes', async () => {
    const readDirectory = await setup()
    act(() => useRunStore.getState().scheduledRunFinished('/proj'))
    await waitFor(() => expect(resultsReads(readDirectory)).toBe(2))
    act(() => useRunStore.getState().scheduledRunFinished('/proj'))
    await waitFor(() => expect(resultsReads(readDirectory)).toBe(3))
  })

  it('ignores a scheduled run of another project', async () => {
    const readDirectory = await setup()
    act(() => useRunStore.getState().scheduledRunFinished('/other'))
    await new Promise((r) => setTimeout(r, 20))
    expect(resultsReads(readDirectory)).toBe(1)
  })
})

describe('ProjectDashboard of a mobile project', () => {
  it('leaves out the browser: no saved logins, and its own first steps', async () => {
    const listSavedLogins = vi.fn().mockResolvedValue({ logins: [], unsupportedReason: null })
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn().mockResolvedValue([]),
      listSavedLogins
    } as unknown as typeof window.api
    useProjectStore.setState({ projectPath: '/mobile' })
    await act(async () => {})
    useProjectStore.setState({
      layout: {
        framework: 'rspec',
        automation: 'appium',
        specPath: 'spec',
        featurePath: 'features',
        helperPath: 'helpers',
        recordable: true
      }
    })
    await act(async () => {
      render(<ProjectDashboard />)
    })
    expect(await screen.findByText('dashboard.noResults.step2Mobile')).toBeInTheDocument()
    expect(listSavedLogins).not.toHaveBeenCalled()
  })
})

it('says why a project outside the folders Raider reads has no results', async () => {
  vi.mocked(toast.error).mockClear()
  useProjectStore.setState({ projectPath: '/Volumes/work/shop' })
  window.api = {
    setActiveProject: vi.fn().mockResolvedValue({ success: true }),
    reportExists: vi.fn().mockResolvedValue(false),
    readDirectory: vi.fn(async () => [{ name: 'run.json', type: 'file', path: '/x/run.json' }]),
    readResults: vi.fn(async () => ({ success: false, error: 'Access denied', notAllowed: true }))
  } as unknown as typeof window.api

  render(<ProjectDashboard />)

  expect(await screen.findByText('testResults.notAllowed')).toBeInTheDocument()
  expect(screen.queryByText('dashboard.noResults.title')).not.toBeInTheDocument()
  expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining('dashboard.error'))
})

describe('ProjectDashboard with a long test name', () => {
  it('lets the column of results be narrower than the name', async () => {
    useProjectStore.setState({ projectPath: '/proj' })
    const results = [{ full_name: 'x'.repeat(200), status: 'passed', attachments: [] }]
    window.api = {
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn(async () => [{ name: 'run.json', type: 'file', path: '/x/run.json' }]),
      readResults: vi.fn(async () => ({ success: true, data: JSON.stringify({ results }) })),
      reportExists: vi.fn(async () => false)
    } as unknown as typeof window.api
    render(<ProjectDashboard />)
    const column = (await screen.findByTestId('row')).closest('.flex-1')
    expect(column).toHaveClass('min-w-0')
  })
})
