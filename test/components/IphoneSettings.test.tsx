import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import toast from 'react-hot-toast'
import DeviceSettings from '@components/DeviceSettings'
import MobileNotReady from '@components/MobileNotReady'
import useProjectStore from '@foundation/Stores/projectStore'
import { useRunStore } from '@foundation/Stores/runStore'
import type { IphoneChange, IphoneSettings } from '@shared/types/iphone'
import en from '@assets/translations/en.json'

const translate = (key: string, options: Record<string, string> = {}): string => {
  const value = key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en)
  if (typeof value !== 'string') throw new Error(`No text for ${key}`)
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => options[name] ?? '')
}
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: typeof translate } => ({ t: translate })
}))
vi.mock('i18next', () => ({ default: { t: (key: string): string => key } }))
vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }))

const phone = { udid: 'I1', name: 'My iPhone', model: 'iPhone 16', version: '27.2.1' }
const teams = [
  { id: 'TEAM123456', name: 'One' },
  { id: 'TEAM654321', name: 'Two' }
]
const app = { id: 'dev.shop', name: 'Shop' }
let iphone: IphoneSettings
const api = {
  setActiveProject: vi.fn().mockResolvedValue({ success: true }),
  readDirectory: vi.fn().mockResolvedValue([]),
  getDeviceSettings: vi.fn(),
  saveDeviceSettings: vi.fn(),
  checkMobileReady: vi.fn(),
  listMobileDevices: vi.fn(),
  getIphoneSettings: vi.fn(),
  saveIphoneChoice: vi.fn(),
  answerIphoneQuestion: vi.fn()
}

beforeEach(async () => {
  vi.clearAllMocks()
  iphone = {
    phones: [phone],
    teams: teams.slice(0, 1),
    chosen: null,
    app,
    picturesShowOtherApps: true
  }
  api.getDeviceSettings.mockResolvedValue({
    platform: 'ios',
    runOn: 'ios',
    ios: { deviceName: 'iPhone 17', platformVersion: '26.0', app: 'Shop.app' }
  })
  api.saveDeviceSettings.mockResolvedValue({ ok: true })
  api.checkMobileReady.mockResolvedValue({ ready: true, checks: [] })
  api.listMobileDevices.mockResolvedValue([
    { os: 'ios', id: 'U1', name: 'iPhone 17', version: '26.0' }
  ])
  api.getIphoneSettings.mockImplementation(async () => iphone)
  api.saveIphoneChoice.mockImplementation(async (_project: string, change: IphoneChange) => {
    if ('udid' in change) {
      iphone = {
        ...iphone,
        chosen: change.udid ? { udid: change.udid, name: 'My iPhone', fresh: false } : null
      }
    } else {
      const freshApp = 'fresh' in change ? change.app : undefined
      iphone = { ...iphone, chosen: { ...iphone.chosen!, ...change, freshApp } }
    }
    return { ok: true }
  })
  ;(window as unknown as { api: object }).api = api
  useProjectStore.setState({ projectPath: '/p' })
  await act(async () => {})
})

const chosen = (): void => {
  iphone.chosen = { udid: 'I1', name: 'My iPhone', fresh: false }
}
const select = (): Promise<HTMLSelectElement> => screen.findByLabelText('Device')

describe('a real iPhone in the device settings', () => {
  it('is chosen for this computer only, and a simulator takes its place', async () => {
    render(<DeviceSettings projectPath="/p" />)
    await screen.findByText('My iPhone · iPhone 16 · 27.2.1')
    fireEvent.change(await select(), { target: { value: 'iphone:I1' } })
    await screen.findByText(en.device.iphone.onlyHere)
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
    expect((await select()).value).toBe('iphone:I1')
    // The simulator's version says nothing about it
    expect(screen.queryByLabelText('OS version')).not.toBeInTheDocument()
    fireEvent.change(await select(), { target: { value: 'U1' } })
    await waitFor(() => expect(api.saveDeviceSettings).toHaveBeenCalled())
    expect(api.saveIphoneChoice).toHaveBeenLastCalledWith('/p', { udid: null })
    expect(screen.queryByTestId('iphone-options')).not.toBeInTheDocument()
  })

  it('stays in the list when it is not connected', async () => {
    chosen()
    iphone.phones = []
    render(<DeviceSettings projectPath="/p" />)
    await screen.findByText('My iPhone (not connected)')
    expect((await select()).value).toBe('iphone:I1')
  })

  it('deletes data only after a yes', async () => {
    chosen()
    render(<DeviceSettings projectPath="/p" />)
    const fresh = await screen.findByRole('switch', { name: en.device.iphone.fresh })
    fireEvent.click(fresh)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.saveIphoneChoice).not.toHaveBeenCalled()
    fireEvent.click(fresh)
    expect(screen.getByRole('dialog')).toHaveTextContent(
      'deletes Shop and all its data from My iPhone'
    )
    fireEvent.click(screen.getByRole('button', { name: en.device.iphone.confirm }))
    await screen.findByText(en.device.iphone.freshOn)
    expect(api.saveIphoneChoice).toHaveBeenCalledExactlyOnceWith('/p', {
      fresh: true,
      app: 'dev.shop'
    })
  })

  it('shows a yes for another app as off', async () => {
    iphone.chosen = { udid: 'I1', name: 'My iPhone', fresh: true, freshApp: 'dev.other' }
    render(<DeviceSettings projectPath="/p" />)
    expect(await screen.findByRole('switch', { name: en.device.iphone.fresh })).not.toBeChecked()
  })

  it('gives the iPhone up for a simulator even when the iPhones are not known', async () => {
    api.getIphoneSettings.mockRejectedValue(new Error('x'))
    render(<DeviceSettings projectPath="/p" />)
    await screen.findByText('iPhone 17 · 26.0')
    fireEvent.change(await select(), { target: { value: 'U1' } })
    await waitFor(() => expect(api.saveIphoneChoice).toHaveBeenCalledWith('/p', { udid: null }))
  })

  it('asks for the team only when there are several', async () => {
    chosen()
    const { unmount } = render(<DeviceSettings projectPath="/p" />)
    await screen.findByTestId('iphone-options')
    expect(screen.queryByLabelText('Team')).not.toBeInTheDocument()
    unmount()
    iphone.teams = teams
    render(<DeviceSettings projectPath="/p" />)
    fireEvent.change(await screen.findByLabelText('Team'), { target: { value: 'TEAM654321' } })
    await waitFor(() =>
      expect(api.saveIphoneChoice).toHaveBeenCalledWith('/p', { team: 'TEAM654321' })
    )
  })
})

describe('a run on a real iPhone that did not start', () => {
  const start = vi.fn()
  beforeEach(() => start.mockReset())
  const show = (reason: 'askReplace' | 'askDelete' | 'locked'): void => {
    const detail = { app: 'Shop', phone: 'My iPhone', question: 'q1' }
    const unsure = { reason: 'iphone' as const, problem: { reason, iphone: detail } }
    const origin = { route: '/', label: '' }
    useRunStore.setState({ start, isStarting: false })
    render(
      <MobileNotReady
        notReady={{ checks: [], unsure, iphone: true, scope: { kind: 'all' }, origin }}
      />
    )
  }

  it.each([
    ['askReplace', en.mobileRun.iphone.replace, 'Its data stays.'],
    ['askDelete', en.mobileRun.iphone.delete, 'all its data are deleted from My iPhone']
  ] as const)('goes on after a yes: %s', async (reason, button, text) => {
    show(reason)
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(start).toHaveBeenCalled())
    expect(api.answerIphoneQuestion).toHaveBeenCalledWith('q1')
    expect(start.mock.calls[0][2]).toEqual({ skipMobileCheck: false })
  })

  it('stays when the answer cannot be saved', async () => {
    api.answerIphoneQuestion.mockRejectedValueOnce(new Error('disk'))
    show('askReplace')
    fireEvent.click(screen.getByRole('button', { name: en.mobileRun.iphone.replace }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.mobileRun.iphone.notSaved))
    expect(start).not.toHaveBeenCalled()
  })

  it('has no Run anyway', () => {
    show('locked')
    expect(screen.getByRole('alert')).toHaveTextContent('My iPhone is locked')
    expect(screen.queryByRole('button', { name: 'Run anyway' })).not.toBeInTheDocument()
  })

  it('has a text for every reason', () => {
    const reasons = [
      'projectLine',
      'settingsUnreadable',
      'settingsChanged',
      'projectCode',
      'otherAppium',
      'notChosen',
      'locked'
    ]
    reasons.push('installFailed', 'uiAutomationOff', 'signingFailed', 'failed')
    for (const reason of reasons) expect(translate(`mobileRun.iphone.${reason}`)).not.toBe('')
  })
})
