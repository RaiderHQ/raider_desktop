import { act, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RunPackagesDialog } from '@components/RunPackages'
import InstallPackagesDialog from '@components/InstallPackagesDialog'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore } from '@foundation/Stores/runStore'
import type { RunView } from '@foundation/run/runModel'
import type { PackagesPlace, PackagesQuestion } from '@shared/types/packages'
import en from '@assets/translations/en.json'

// The real words: they are what this dialog is for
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

const QUESTION: PackagesQuestion = {
  id: 'q1',
  names: ['rspec', 'ruby_raider'],
  exact: true,
  place: { rubyVersion: '3.4.12', folder: '/rubies/3.4.12/gems', shared: true }
}
const installPackages = vi.fn()

const ask = (over: Partial<PackagesQuestion> = {}): HTMLElement => {
  const run = { finished: { status: 'needsPackages', packages: { ...QUESTION, ...over } } }
  useRunStore.setState({ run: run as unknown as RunView, askingPackages: true, installPackages })
  render(
    <>
      <button>Run</button>
      <RunPackagesDialog />
    </>
  )
  return screen.getByRole('dialog')
}

beforeEach(() => {
  installPackages.mockReset()
  // What the project store calls when a project is opened
  window.api = {
    readDirectory: vi.fn().mockResolvedValue([]),
    setActiveProject: vi.fn().mockResolvedValue({ success: true })
  } as unknown as typeof window.api
  useRunStore.setState({ run: null, askingPackages: false })
})

describe('RunPackagesDialog', () => {
  it('says what, where, who else uses it, and that Raider can change', () => {
    const dialog = ask()
    expect(dialog).toHaveAccessibleName('Install the packages this project needs?')
    expect(dialog).toHaveTextContent("aren't installed: rspec, ruby_raider.")
    expect(dialog).toHaveTextContent('the Ruby on this computer (version 3.4.12)')
    expect(dialog).toHaveTextContent('/rubies/3.4.12/gems')
    expect(dialog).toHaveTextContent(en.packages.othersUseIt)
    expect(dialog).toHaveTextContent(en.packages.raiderChanges)
    expect(dialog).toHaveTextContent(en.packages.after)
    // A screen reader hears all of it when the dialog opens
    expect(dialog).toHaveAccessibleDescription(/3\.4\.12.*rubies.*Other projects/)
  })

  it('installs only on Install', () => {
    ask()
    expect(installPackages).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect(installPackages).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Not now', (): unknown => fireEvent.click(screen.getByRole('button', { name: 'Not now' }))],
    ['Escape', (d: HTMLElement): unknown => fireEvent.keyDown(d, { key: 'Escape' })],
    ['a click outside', (d: HTMLElement): unknown => fireEvent.click(d.parentElement!)]
  ])('%s means no', (_name, answer) => {
    const dialog = ask()
    act(() => void answer(dialog))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(installPackages).not.toHaveBeenCalled()
  })

  it('a click inside leaves it open', () => {
    fireEvent.click(ask())
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('starts on Not now, keeps Tab inside, and gives the focus back', () => {
    render(<button>Run the tests</button>)
    const run = screen.getByRole('button', { name: 'Run the tests' })
    run.focus()
    const dialog = ask()
    const notNow = screen.getByRole('button', { name: 'Not now' })
    const install = screen.getByRole('button', { name: 'Install' })
    expect(notNow).toHaveFocus()
    fireEvent.keyDown(notNow, { key: 'Tab', shiftKey: true })
    expect(install).toHaveFocus()
    fireEvent.keyDown(install, { key: 'Tab' })
    expect(notNow).toHaveFocus()
    act(() => void fireEvent.keyDown(dialog, { key: 'Escape' }))
    expect(run).toHaveFocus()
  })

  // A click on something that takes no focus gives it to the nearest parent that does, or to the page
  const focusByClick = (element: HTMLElement): HTMLElement => {
    const target = element.closest<HTMLElement>('button, a[href], [tabindex]') ?? document.body
    if (target === document.body) (document.activeElement as HTMLElement | null)?.blur()
    else target.focus()
    return target
  }

  it('Escape still means no after a click on the text or the folder', () => {
    ask()
    const at = focusByClick(screen.getByText('/rubies/3.4.12/gems'))
    act(() => void fireEvent.keyDown(at, { key: 'Escape' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps Tab inside after such a click', () => {
    const at = focusByClick(ask())
    fireEvent.keyDown(at, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('button', { name: 'Install' })).toHaveFocus()
  })

  describe('in a window too low for the text', () => {
    let height: ReturnType<typeof vi.spyOn>[] = []
    const heights = (content: number, visible: number): void => {
      height.forEach((spy) => spy.mockRestore())
      height = [
        vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(content),
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(visible)
      ]
    }
    afterEach(() => height.forEach((spy) => spy.mockRestore()))

    it('Tab reaches the text, to scroll it; the focus still starts on Not now', () => {
      heights(400, 270)
      ask()
      const text = screen.getByRole('region', { name: en.packages.details })
      expect(text).toHaveTextContent('/rubies/3.4.12/gems')
      expect(text).toHaveAttribute('tabindex', '0')
      const notNow = screen.getByRole('button', { name: 'Not now' })
      expect(notNow).toHaveFocus()
      screen.getByRole('button', { name: 'Install' }).focus()
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
      expect(text).toHaveFocus()
      fireEvent.keyDown(text, { key: 'Tab', shiftKey: true })
      expect(screen.getByRole('button', { name: 'Install' })).toHaveFocus()
    })

    it('is not a stop when all of it fits, and follows the size of the window', () => {
      heights(400, 400)
      ask()
      expect(screen.queryByRole('region')).toBeNull()
      heights(400, 270)
      act(() => void window.dispatchEvent(new Event('resize')))
      const text = screen.getByRole('region')
      text.focus()
      heights(400, 400)
      act(() => void window.dispatchEvent(new Event('resize')))
      expect(screen.queryByRole('region')).toBeNull()
      // Still inside, so Escape and Tab keep working
      expect(text).toHaveFocus()
      fireEvent.keyDown(text, { key: 'Tab', shiftKey: true })
      expect(screen.getByRole('button', { name: 'Install' })).toHaveFocus()
    })
  })

  it('closes when another project is opened', () => {
    ask()
    act(() => useProjectStore.setState({ projectPath: '/work/other' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useRunStore.getState().askingPackages).toBe(false)
    expect(installPackages).not.toHaveBeenCalled()
  })

  it('tells a screen reader the folder in the place where it said it was looking', () => {
    const dialog = (place?: PackagesPlace): JSX.Element => (
      <InstallPackagesDialog
        title="t"
        place={place}
        withRaider
        onInstall={vi.fn()}
        onCancel={vi.fn()}
      >
        <p>why</p>
      </InstallPackagesDialog>
    )
    const { rerender } = render(dialog())
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(en.packages.finding)
    rerender(dialog(QUESTION.place!))
    expect(screen.getByRole('status')).toBe(status)
    expect(status).toHaveTextContent('/rubies/3.4.12/gems')
    expect(status).not.toHaveTextContent(en.packages.finding)
  })

  it('says Raider can change only when it is among the packages', () => {
    expect(ask({ names: ['watir'] })).not.toHaveTextContent(en.packages.raiderChanges)
  })

  it("lists the project's own packages when the missing ones aren't known", () => {
    const dialog = ask({ names: ['watir'], exact: false })
    expect(dialog).toHaveTextContent(
      "The tests can't run yet. This project uses watir, and the packages those need. Some or all of them aren't installed."
    )
    expect(dialog).toHaveTextContent(en.packages.raiderChanges)
  })

  it('shortens a long list', () => {
    const names = Array.from({ length: 20 }, (_, i) => `gem${i}`)
    expect(ask({ names })).toHaveTextContent('gem6, gem7 and 12 more.')
  })

  it("a folder of the project's own leaves the Ruby on this computer alone", () => {
    const place = { rubyVersion: '3.4.12', folder: '/work/shop/vendor', shared: false }
    const dialog = ask({ place })
    expect(dialog).toHaveTextContent('/work/shop/vendor')
    expect(dialog).toHaveTextContent(en.packages.rubyStays)
    expect(dialog).not.toHaveTextContent(en.packages.othersUseIt)
    expect(dialog).not.toHaveTextContent(en.packages.raiderChanges)
  })

  it('says so when the folder is unknown', () => {
    expect(ask({ place: null })).toHaveTextContent(en.packages.placeUnknown)
  })
})
