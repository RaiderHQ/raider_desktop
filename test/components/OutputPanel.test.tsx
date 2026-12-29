import { render, screen } from '@testing-library/react'
import OutputPanel from '@components/OutputPanel'
import '@testing-library/jest-dom'
import type { Step } from '@shared/types/step'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))

const rspecJson = JSON.stringify({
  summary: { duration: 1.5, example_count: 2, failure_count: 1, pending_count: 0 },
  summary_line: '2 examples, 1 failure',
  examples: [
    { description: 'does something', status: 'passed', exception: null },
    { description: 'fails here', status: 'failed', exception: { message: 'expected true' } }
  ]
})

describe('OutputPanel', () => {
  it('renders placeholder when output is empty', () => {
    render(<OutputPanel output="" />)
    expect(screen.getByText('recorder.outputPanel.placeholder')).toBeInTheDocument()
  })

  it('renders raw text when output is not JSON', () => {
    render(<OutputPanel output="plain text output" />)
    expect(screen.getByText('plain text output')).toBeInTheDocument()
  })

  it('formats valid RSpec JSON output', () => {
    render(<OutputPanel output={rspecJson} />)
    expect(screen.getByText(/does something: PASSED/)).toBeInTheDocument()
    expect(screen.getByText(/fails here: FAILED/)).toBeInTheDocument()
    expect(screen.getByText(/expected true/)).toBeInTheDocument()
    expect(screen.getByText(/2 examples, 1 failure/)).toBeInTheDocument()
  })

  it('shows nothing that could be a password', () => {
    const typed = { id: 't', kind: 'type', element: { strategy: 'id', value: 'p' }, text: '' }
    const message = 'expected the block to have value "x", last seen "hunter2" after 1.0s'
    const compared = '\nexpected: "x"\n     got: "hunter3"\n'
    const output = JSON.stringify({
      summary: {},
      examples: [message, compared].map((text) => ({
        description: 'a',
        status: 'failed',
        exception: { message: text }
      }))
    })
    const secret = [{ ...typed, secret: true } as Step]
    for (const shown of [output, message]) {
      const { container, unmount } = render(<OutputPanel output={shown} steps={secret} />)
      expect(container.textContent).toContain('"x"')
      expect(container.textContent).not.toContain('hunter')
      unmount()
    }
  })

  it('shows nothing that could be a password in JSON without examples either', () => {
    const message = 'expected the block to have value "x", last seen "hunter2" after 1.0s'
    const { container } = render(<OutputPanel output={JSON.stringify({ message })} />)
    expect(container.textContent).toContain('last seen run.hiddenValue after 1.0s')
    expect(container.textContent).not.toContain('hunter')
  })

  it('renders pretty-printed JSON when it has no summary field', () => {
    const jsonWithoutSummary = JSON.stringify({ foo: 'bar' })
    render(<OutputPanel output={jsonWithoutSummary} />)
    expect(screen.getByText(/\"foo\"/)).toBeInTheDocument()
  })
})
