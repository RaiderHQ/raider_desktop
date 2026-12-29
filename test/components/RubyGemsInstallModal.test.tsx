import { render, screen, fireEvent } from '@testing-library/react'
import RubyGemsInstallModal from '@components/RubyGemsInstallModal'
import useRubyStore from '@foundation/Stores/rubyStore'
import '@testing-library/jest-dom'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, string>) => opts ? `${key} ${JSON.stringify(opts)}` : key })
}))

const getPackagesPlace = vi.fn()

beforeEach(() => {
  // @ts-expect-error - Mocking window.api
  window.api = { getPackagesPlace }
  useRubyStore.setState({ gemPrefix: 'prefix &&' })
  const root = document.createElement('div')
  root.id = 'root'
  document.body.appendChild(root)
})

afterEach(() => {
  document.getElementById('root')?.remove()
})

describe('RubyGemsInstallModal', () => {
  const defaultProps = {
    missingGems: ['selenium-webdriver', 'rspec'],
    onInstall: vi.fn(),
    onClose: vi.fn()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    getPackagesPlace.mockResolvedValue({ rubyVersion: '3.4.12', folder: '/gems', shared: true })
  })

  it('says which folder they go into, for the Ruby they are installed with', async () => {
    const { rerender } = render(<RubyGemsInstallModal {...defaultProps} />)
    expect(await screen.findByText('/gems')).toBeInTheDocument()
    expect(getPackagesPlace).toHaveBeenLastCalledWith('prefix &&', false)
    // Neither of these is Ruby Raider itself
    expect(screen.queryByText('packages.raiderChanges')).not.toBeInTheDocument()

    rerender(
      <RubyGemsInstallModal {...defaultProps} missingGems={['ruby_raider']} gemPrefix="other &&" />
    )
    expect(await screen.findByText('packages.raiderChanges')).toBeInTheDocument()
    expect(getPackagesPlace).toHaveBeenLastCalledWith('other &&', false)
  })

  it('renders the title', () => {
    render(<RubyGemsInstallModal {...defaultProps} />)
    expect(screen.getAllByText('recorder.rubyGemsInstallModal.title').length).toBeGreaterThan(0)
  })

  it('renders a message containing the missing gem names', () => {
    render(<RubyGemsInstallModal {...defaultProps} />)
    expect(screen.getByText(/selenium-webdriver, rspec/)).toBeInTheDocument()
  })

  it('calls onInstall when the Install button is clicked', async () => {
    render(<RubyGemsInstallModal {...defaultProps} />)
    await screen.findByText('/gems')
    fireEvent.click(screen.getByText('recorder.rubyGemsInstallModal.yes'))
    expect(defaultProps.onInstall).toHaveBeenCalledTimes(1)
  })

  it('calls onClose when the No button is clicked', () => {
    render(<RubyGemsInstallModal {...defaultProps} />)
    fireEvent.click(screen.getByText('recorder.rubyGemsInstallModal.no'))
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1)
  })
})
