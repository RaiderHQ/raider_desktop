import { render, screen, within, fireEvent, act, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ipcSubscriptions } from '../helpers/ipcSubscriptions'
import { MemoryRouter, Route, Routes } from 'react-router'
import TestsWorkspace from '@components/TestsWorkspace'
import { toRouteParam } from '@foundation/testKey'
import useRecorderStore from '@foundation/Stores/recorderStore'
import { useTestsListStore } from '@foundation/Stores/testsListStore'
import useRunOutputStore from '@foundation/Stores/runOutputStore'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore } from '@foundation/Stores/runStore'
import { useTickedTestsStore } from '@foundation/Stores/tickedTestsStore'
import type { Test } from '@foundation/Types/test'
import en from '@assets/translations/en.json'

// The real copy, so the toast text can be checked word for word
const translate = (key: string, options: Record<string, string> = {}): string => {
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en)
  if (typeof value !== 'string') return key
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => options[name] ?? '')
}
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: typeof translate } => ({ t: translate })
}))

const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() })
)
vi.mock('react-hot-toast', () => ({
  default: mockToast,
  toast: mockToast,
  Toaster: (): null => null
}))

const step = (id: string): Test['steps'][number] => ({
  id,
  kind: 'navigate',
  url: `https://x.test/${id}`
})

const search: Test = {
  id: 't1',
  name: 'Search products',
  url: 'https://x.test/search',
  steps: [step('a')],
  ownership: 'recorded'
}
const checkout: Test = {
  id: 't2',
  name: 'Checkout',
  url: 'https://x.test/checkout',
  steps: [step('c')],
  ownership: 'recorded'
}
const savedTests = [search, checkout]

const listeners = new Map<string, (...args: unknown[]) => unknown>()
const emit = async (channel: string, ...args: unknown[]): Promise<void> => {
  await act(async () => {
    await listeners.get(channel)?.(...args)
  })
}

const api = {
  getTests: vi.fn(),
  listProjectTests: vi.fn(),
  saveRecording: vi.fn(),
  saveTrace: vi.fn(),
  stopRecordingMain: vi.fn(),
  cancelReplay: vi.fn(),
  renderStep: vi.fn(),
  setRecordingState: vi.fn(),
  setMenuRecording: vi.fn(),
  onFlushRecording: vi.fn(() => (): void => {}),
  flushRecordingDone: vi.fn()
}

const keyOf = (test: Test): string => toRouteParam(`id:${test.id}`)

const renderWorkspace = (test: Test = search): void => {
  render(
    <MemoryRouter initialEntries={[`/overview/tests/${keyOf(test)}`]}>
      <Routes>
        <Route path="/overview/tests/:testKey" element={<TestsWorkspace />} />
        <Route path="/overview/tests" element={<TestsWorkspace />} />
      </Routes>
    </MemoryRouter>
  )
}

/** Opens the test, then puts it in recording the way start() and main do. */
const recording = async (test: Test = search): Promise<void> => {
  renderWorkspace(test)
  await screen.findByDisplayValue(test.name)
  act(() => {
    useRecorderStore.getState().setRecordingTarget({ kind: 'test' })
    useRecorderStore.getState().setRecordingBrowser({ url: test.url ?? '', preloadPath: '/p.js' })
  })
  await emit('recording-started', test.url)
}

beforeEach(() => {
  vi.clearAllMocks()
  listeners.clear()
  api.getTests.mockResolvedValue(savedTests)
  api.listProjectTests.mockResolvedValue([
    {
      name: 'Search products',
      file: 'spec/search_products_spec.rb',
      testId: 't1',
      ownership: 'recorded'
    },
    { name: 'Checkout', file: 'spec/checkout_spec.rb', testId: 't2', ownership: 'recorded' }
  ])
  api.saveRecording.mockImplementation(async (_path: string, test: Test) => ({
    success: true,
    test: { ...test, file: 'spec/search_products_spec.rb' }
  }))
  api.saveTrace.mockResolvedValue({ success: true })
  api.renderStep.mockImplementation(async (s: { url?: string }) => `goto ${s.url ?? ''}`)
  // @ts-expect-error - Mocking window.api
  window.api = api
  Object.assign(window.api, ipcSubscriptions(listeners))
  useRecorderStore.getState().resetForProject()
  useRecorderStore.setState({ showCode: false, isOutputVisible: false })
  useTestsListStore.setState({ rows: null })
  useRunOutputStore.setState({ runOutput: '' })
  useProjectStore.setState({ layout: null })
})

describe('TestsWorkspace on a ruby_raider below 4.0', () => {
  it('replaces the right pane with the update notice and keeps the tests list', async () => {
    useProjectStore.setState({
      layout: {
        framework: 'rspec',
        automation: 'selenium',
        specPath: 'spec',
        featurePath: 'features',
        helperPath: 'helpers',
        recordable: false,
        unsupportedReason: 'gemTooOld',
        runtimeSupported: false,
        rubyRaiderVersion: '3.15.2'
      }
    })
    render(
      <MemoryRouter initialEntries={['/overview/tests']}>
        <Routes>
          <Route path="/overview/tests" element={<TestsWorkspace />} />
        </Routes>
      </MemoryRouter>
    )

    expect(await screen.findByRole('button', { name: /Search products/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Checkout/ })).toBeInTheDocument()
    expect(screen.getByTestId('project-needs-update')).toBeInTheDocument()
    expect(screen.queryByText(en.tests.selectOrCreate)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.testPage.record })).not.toBeInTheDocument()
  })
})

describe('TestsWorkspace Delete from the list', () => {
  const gemTooOld = {
    framework: 'rspec',
    automation: 'selenium',
    specPath: 'spec',
    featurePath: 'features',
    helperPath: 'helpers',
    recordable: false,
    unsupportedReason: 'gemTooOld',
    runtimeSupported: false
  } as const
  afterEach(() => useProjectStore.setState({ projectPath: null }))
  const deleteFromList = async (name: string): Promise<void> => {
    const row = await screen.findByRole('button', { name: new RegExp(name) })
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('menuitem', { name: en.tests.menu.delete }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: en.tests.delete.confirm }))
    })
  }
  const renderAt = (): void => {
    Object.assign(window.api, {
      trashTest: vi.fn().mockResolvedValue({ success: true }),
      setActiveProject: vi.fn().mockResolvedValue({ success: true }),
      readDirectory: vi.fn().mockResolvedValue([])
    })
    useProjectStore.setState({ layout: gemTooOld, projectPath: '/p' })
    render(
      <MemoryRouter initialEntries={[`/overview/tests/${keyOf(search)}`]}>
        <Routes>
          <Route path="/overview/tests/:testKey" element={<TestsWorkspace />} />
          <Route
            path="/overview/tests"
            element={
              <>
                <TestsWorkspace />
                <span>back on the list</span>
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    )
  }

  it('leaves the selected test once it is in the Trash', async () => {
    renderAt()
    await deleteFromList('Search products')
    expect(window.api.trashTest).toHaveBeenCalledWith('/p', 'spec/search_products_spec.rb')
    expect(await screen.findByText('back on the list')).toBeInTheDocument()
  })

  it('stays on the selected test when another one is deleted', async () => {
    renderAt()
    await deleteFromList('Checkout')
    expect(window.api.trashTest).toHaveBeenCalledWith('/p', 'spec/checkout_spec.rb')
    expect(screen.queryByText('back on the list')).not.toBeInTheDocument()
  })
})

describe('TestsWorkspace recording mode', () => {
  it('folds the list into a rail and shows the recording layout', async () => {
    await recording()
    await emit('new-recorded-step', step('n'))

    expect(screen.queryByRole('button', { name: /Search products/ })).not.toBeInTheDocument()
    const rail = screen.getByTestId('tests-rail')
    expect(rail).toHaveTextContent('Tests')
    expect(rail).toHaveClass('w-10')
    expect(rail).not.toHaveClass('w-24')
    expect(within(rail).getByRole('button', { name: 'Tests' })).toBeInTheDocument()
    expect(screen.getByText('Recording')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop & save' })).toBeInTheDocument()
    expect(document.querySelector('.w-\\[40\\%\\]')).toBeInTheDocument()
    expect(document.querySelector('.w-\\[60\\%\\]')).toBeInTheDocument()

    const latest = document.querySelectorAll('[data-latest="true"]')
    expect(latest).toHaveLength(1)
    expect(latest[0]).toHaveTextContent('https://x.test/n')
  })

  it('Stop & save saves once, says where, and brings the list back on the test', async () => {
    await recording()
    await emit('new-recorded-step', step('n'))
    api.saveRecording.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Stop & save' }))

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith(
        'Saved to your project as Search products (spec/search_products_spec.rb)'
      )
    )
    expect(api.saveRecording).toHaveBeenCalledTimes(1)
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: 't1', steps: [expect.anything(), step('n')] })
    )
    expect(screen.queryByTestId('tests-rail')).not.toBeInTheDocument()
    const row = await screen.findByRole('button', { name: /Search products/ })
    expect(row).toHaveAttribute('aria-current', 'true')
  })

  it('the rail leaves the recording, saving it on the way', async () => {
    await recording()
    await emit('new-recorded-step', step('n'))
    const traceStep = { id: 'tr1', command: 'click', timestamp: 1, url: 'https://x.test' }
    await emit('new-trace-step', traceStep)
    api.saveRecording.mockClear()

    fireEvent.click(screen.getByRole('button', { name: /Tests/ }))

    await waitFor(() => expect(api.saveRecording).toHaveBeenCalledTimes(1))
    expect(api.saveTrace).toHaveBeenCalledTimes(1)
    expect(api.saveTrace).toHaveBeenCalledWith(expect.any(String), 't1', [traceStep], expect.any(Array))
    expect(api.stopRecordingMain).toHaveBeenCalled()
    expect(api.saveRecording).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ id: 't1', steps: [expect.anything(), step('n')] })
    )
    expect(await screen.findByText(en.tests.selectOrCreate)).toBeInTheDocument()
    expect(screen.queryByTestId('tests-rail')).not.toBeInTheDocument()
  })

  it('autosave waits while recording; the save happens on stop', async () => {
    await recording()
    api.saveRecording.mockClear()
    vi.useFakeTimers()
    try {
      await emit('new-recorded-step', step('n'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(api.saveRecording).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('TestsWorkspace tag filter', () => {
  const withTags = (searchTags: string[], checkoutTags: string[]): void => {
    api.listProjectTests.mockResolvedValue([
      {
        name: 'Search products',
        file: 'spec/search_products_spec.rb',
        testId: 't1',
        ownership: 'recorded',
        tags: searchTags
      },
      {
        name: 'Checkout',
        file: 'spec/checkout_spec.rb',
        testId: 't2',
        ownership: 'recorded',
        tags: checkoutTags
      }
    ])
  }
  const renderList = (): void => {
    render(
      <MemoryRouter initialEntries={['/overview/tests']}>
        <Routes>
          <Route path="/overview/tests" element={<TestsWorkspace />} />
        </Routes>
      </MemoryRouter>
    )
  }

  it('shows only the tests with the chosen tag', async () => {
    withTags(['smoke'], [])
    renderList()
    await screen.findByRole('button', { name: /Search products/ })
    fireEvent.change(screen.getByTestId('tag-filter'), { target: { value: 'smoke' } })
    expect(screen.getByRole('button', { name: /Search products/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Checkout/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByTestId('tag-filter'), { target: { value: '' } })
    expect(screen.getByRole('button', { name: /Checkout/ })).toBeInTheDocument()
  })

  it('hides the filter when no test has a tag', async () => {
    withTags([], [])
    renderList()
    await screen.findByRole('button', { name: /Search products/ })
    expect(screen.queryByTestId('tag-filter')).not.toBeInTheDocument()
  })

  it('falls back to all tests when the filtered tag disappears', async () => {
    withTags(['smoke'], [])
    renderList()
    await screen.findByRole('button', { name: /Search products/ })
    fireEvent.change(screen.getByTestId('tag-filter'), { target: { value: 'smoke' } })
    expect(screen.queryByRole('button', { name: /Checkout/ })).not.toBeInTheDocument()
    withTags(['regression'], [])
    await act(async () => {
      await useTestsListStore.getState().reload()
    })
    expect(screen.getByRole('button', { name: /Search products/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Checkout/ })).toBeInTheDocument()
    expect(screen.getByTestId('tag-filter')).toHaveValue('')
  })

  it('gives Run tagged tests the filtered tag', async () => {
    withTags(['smoke'], [])
    const start = vi.fn()
    useRunStore.setState({ start } as never)
    renderList()
    await screen.findByRole('button', { name: /Search products/ })
    fireEvent.change(screen.getByTestId('tag-filter'), { target: { value: 'smoke' } })
    fireEvent.click(screen.getByRole('button', { name: 'More test actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run tagged tests' }))
    expect(start).toHaveBeenCalledWith(
      { kind: 'tags', tags: ['smoke'] },
      { route: '/overview', label: 'Tests tagged smoke' }
    )
  })
})

describe('TestsWorkspace ticking', () => {
  afterEach(() => useProjectStore.setState({ projectPath: null }))
  const renderTicking = (onScheduleTicked = vi.fn()): void => {
    Object.assign(window.api, { setActiveProject: vi.fn().mockResolvedValue({ success: true }) })
    useProjectStore.setState({
      projectPath: '/p',
      layout: {
        framework: 'rspec',
        automation: 'selenium',
        specPath: 'spec',
        featurePath: 'features',
        helperPath: 'helpers',
        recordable: false,
        unsupportedReason: 'gemTooOld',
        runtimeSupported: false
      }
    })
    render(
      <MemoryRouter initialEntries={['/overview/tests']}>
        <Routes>
          <Route
            path="/overview/tests"
            element={<TestsWorkspace onScheduleTicked={onScheduleTicked} />}
          />
        </Routes>
      </MemoryRouter>
    )
  }

  it('hands Schedule… the ticked files', async () => {
    const onScheduleTicked = vi.fn()
    renderTicking(onScheduleTicked)
    await screen.findByRole('button', { name: /Checkout/ })
    fireEvent.click(screen.getByRole('button', { name: en.tests.select }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tick Checkout' }))
    fireEvent.click(screen.getByRole('button', { name: en.tests.scheduleTicked }))
    expect(onScheduleTicked).toHaveBeenCalledWith(['spec/checkout_spec.rb'])
  })

  it('recording folds the list away and ends Select mode', async () => {
    renderTicking()
    await screen.findByRole('button', { name: /Checkout/ })
    fireEvent.click(screen.getByRole('button', { name: en.tests.select }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Tick Checkout' }))

    act(() => useRecorderStore.setState({ isRecording: true }))
    expect(screen.getByTestId('tests-rail')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    act(() => useRecorderStore.setState({ isRecording: false }))

    expect(screen.getByRole('button', { name: en.tests.select })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(useTickedTestsStore.getState().ticked('/p')).toEqual(['spec/checkout_spec.rb'])
  })
})
