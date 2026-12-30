import { createRef } from 'react'
import type React from 'react'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import DeviceSettings from '@components/DeviceSettings'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import type {
  DeviceFields,
  DeviceSettings as Settings,
  MobileReadiness
} from '@shared/types/mobile'
import en from '../../src/renderer/src/assets/translations/en.json'

// Resolves keys against en.json, so the tests check the real copy
const lookup = (key: string): string =>
  key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en) as string
vi.mock('react-i18next', () => ({
  useTranslation: (): { t: (key: string) => string } => ({ t: lookup })
}))

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock('react-hot-toast', () => ({
  default: {
    error: (m: string): void => toastError(m),
    success: (m: string): void => toastSuccess(m)
  }
}))

const READY: MobileReadiness = { ready: true, checks: [] }
const noApp = (detail: string): MobileReadiness => ({
  ready: false,
  checks: [
    { id: 'appium', ok: true, detail: '' },
    { id: 'app', ok: false, detail, problem: detail ? 'missing' : 'notChosen' }
  ]
})

const PROJECT = '/projects/shop-app'

const iosFields: DeviceFields = {
  deviceName: 'iPhone 15',
  platformVersion: '17.0',
  app: 'RaiderTestApp.app'
}
const androidFields: DeviceFields = {
  deviceName: 'Pixel 8 API 34',
  platformVersion: '14',
  app: 'app.apk'
}

const api = {
  getDeviceSettings: vi.fn(),
  saveDeviceSettings: vi.fn(),
  checkMobileReady: vi.fn(),
  listMobileDevices: vi.fn(),
  chooseAppFile: vi.fn(),
  getIphoneSettings: vi.fn(),
  saveIphoneChoice: vi.fn(),
  // Opening a project in the store activates it and lists its files
  setActiveProject: vi.fn().mockResolvedValue({ success: true }),
  readDirectory: vi.fn().mockResolvedValue([])
}

beforeEach(() => {
  vi.clearAllMocks()
  api.getIphoneSettings.mockResolvedValue({
    phones: [],
    teams: [],
    chosen: null,
    app: null,
    picturesShowOtherApps: false
  })
  api.saveIphoneChoice.mockResolvedValue({ ok: true })
  api.getDeviceSettings.mockResolvedValue({
    platform: 'ios',
    runOn: 'ios',
    ios: iosFields
  } satisfies Settings)
  api.saveDeviceSettings.mockResolvedValue({ ok: true })
  api.checkMobileReady.mockResolvedValue(READY)
  api.listMobileDevices.mockResolvedValue([])
  api.chooseAppFile.mockResolvedValue({ cancelled: true })
  // @ts-expect-error - partial window.api
  window.api = api
  useProjectStore.setState({ projectPath: PROJECT })
  useMobileStore.setState({ readiness: null })
})

const renderSection = async (appFileRef?: React.Ref<HTMLElement>): Promise<void> => {
  await act(async () => {
    render(<DeviceSettings projectPath={PROJECT} appFileRef={appFileRef} />)
  })
}

describe('a file that names another device', () => {
  const both = { platform: 'cross_platform', ios: iosFields, android: androidFields } as const

  it('is told next to the choice of the phone that runs', async () => {
    api.getDeviceSettings.mockResolvedValue({ ...both, runOn: 'android' })
    api.checkMobileReady.mockResolvedValue({ ...READY, otherDevice: true })
    await renderSection()
    expect(screen.getByTestId('device-android-other')).toHaveTextContent(
      "This project's settings name another device, so tests run on that one."
    )
    expect(screen.queryByTestId('device-ios-other')).not.toBeInTheDocument()
  })

  it('is not told from what is known about another project', async () => {
    // The answer about this one is still on its way
    api.checkMobileReady.mockReturnValue(new Promise(() => {}))
    useMobileStore.setState({
      readiness: { projectPath: '/other', checks: [], otherDevice: true }
    })
    await renderSection()
    expect(screen.queryByTestId('device-ios-other')).not.toBeInTheDocument()
  })
})

describe('DeviceSettings, single platform', () => {
  it('shows one group of fields', async () => {
    await renderSection()
    expect(screen.getByRole('heading', { name: 'Device settings' })).toBeInTheDocument()
    expect(screen.getAllByLabelText('Device name')).toHaveLength(1)
    expect(screen.getByLabelText('Device name')).toHaveValue('iPhone 15')
    expect(screen.getByLabelText('OS version')).toHaveValue('17.0')
    expect(screen.getByLabelText('App file')).toHaveValue('RaiderTestApp.app')
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('saves an edited device name on blur, then says it saved', async () => {
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { deviceName: 'iPhone 16' }
    })
    expect(toastSuccess).toHaveBeenCalledWith('Saved')
  })

  it('saves on Enter', async () => {
    await renderSection()
    const input = screen.getByLabelText('OS version')
    fireEvent.change(input, { target: { value: '18.0' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { platformVersion: '18.0' }
    })
  })

  it('never saves an empty field', async () => {
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: '   ' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it('does not save a field that did not change', async () => {
    await renderSection()
    await act(async () => {
      fireEvent.blur(screen.getByLabelText('Device name'))
    })
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it('shows its own message when a save fails, never the raw error', async () => {
    api.saveDeviceSettings.mockResolvedValue({ error: 'The device settings could not be saved.' })
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(toastError).toHaveBeenCalledWith("Raider couldn't save the device settings.")
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('saves once when Enter is followed by a blur', async () => {
    let resolveSave: (value: { ok: true }) => void = () => {}
    api.saveDeviceSettings.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSave = resolve))
    )
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
      fireEvent.blur(input)
    })
    await act(async () => resolveSave({ ok: true }))
    expect(api.saveDeviceSettings).toHaveBeenCalledTimes(1)
    expect(toastSuccess).toHaveBeenCalledTimes(1)
  })

  it('saves the same value again after a failed save', async () => {
    api.saveDeviceSettings.mockResolvedValueOnce({ error: 'x' })
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledTimes(2)
  })

  it('puts an emptied field back to the saved value without saving', async () => {
    await renderSection()
    const input = screen.getByLabelText('App file')
    fireEvent.change(input, { target: { value: '' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(input).toHaveValue('RaiderTestApp.app')
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it('ignores a save that finishes after the project changed', async () => {
    let resolveSave: (value: { ok: true }) => void = () => {}
    api.saveDeviceSettings.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSave = resolve))
    )
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    await act(async () => {
      useProjectStore.setState({ projectPath: '/projects/other' })
    })
    await act(async () => resolveSave({ ok: true }))
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(toastError).not.toHaveBeenCalled()
  })

  it('ignores a failed save that finishes after the project changed', async () => {
    let resolveSave: (value: { error: string }) => void = () => {}
    api.saveDeviceSettings.mockImplementationOnce(
      () => new Promise((resolve) => (resolveSave = resolve))
    )
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    await act(async () => {
      useProjectStore.setState({ projectPath: '/projects/other' })
    })
    await act(async () => resolveSave({ error: 'This project is not open.' }))
    expect(toastError).not.toHaveBeenCalled()
  })

  it('saves Android fields to the top block', async () => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'android',
      runOn: 'android',
      android: androidFields
    })
    await renderSection()
    const input = screen.getByLabelText('Device name')
    fireEvent.change(input, { target: { value: 'Pixel 9' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { deviceName: 'Pixel 9' }
    })
  })
})

describe('DeviceSettings, cross-platform', () => {
  beforeEach(() => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'cross_platform',
      runOn: 'ios',
      ios: iosFields,
      android: androidFields
    } satisfies Settings)
  })

  it('shows a Run on choice and an iOS and an Android group', async () => {
    await renderSection()
    const runOn = screen.getByRole('radiogroup', { name: 'Run tests on' })
    expect(within(runOn).getByRole('radio', { name: 'iPhone (iOS)' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    const ios = screen.getByRole('group', { name: 'iPhone (iOS)' })
    const android = screen.getByRole('group', { name: 'Android' })
    expect(within(ios).getByLabelText('Device name')).toHaveValue('iPhone 15')
    expect(within(android).getByLabelText('Device name')).toHaveValue('Pixel 8 API 34')
  })

  it('saves Run on when it changes', async () => {
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Android' }))
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, { runOn: 'android' })
    expect(screen.getByRole('radio', { name: 'Android' })).toHaveAttribute('aria-checked', 'true')
    // The other platform's app file is the one a run now needs
    expect(api.checkMobileReady).toHaveBeenCalledTimes(2)
  })

  it('shows no choice when the project names no platform, and saves the first one', async () => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'cross_platform',
      runOn: null,
      ios: iosFields,
      android: androidFields
    })
    await renderSection()
    expect(screen.getByText('Choose which phone to run the tests on.')).toBeInTheDocument()
    const iphone = screen.getByRole('radio', { name: 'iPhone (iOS)' })
    expect(iphone).toHaveAttribute('aria-checked', 'false')
    await act(async () => void fireEvent.click(iphone))
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, { runOn: 'ios' })
    expect(iphone).toHaveAttribute('aria-checked', 'true')
  })

  it('puts Run on back when the save fails', async () => {
    api.saveDeviceSettings.mockResolvedValue({ error: 'nope' })
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: 'Android' }))
    })
    expect(screen.getByRole('radio', { name: 'iPhone (iOS)' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    expect(toastError).toHaveBeenCalledWith("Raider couldn't save the device settings.")
  })

  it('saves each group to its own block', async () => {
    await renderSection()
    const iosName = within(screen.getByRole('group', { name: 'iPhone (iOS)' })).getByLabelText(
      'Device name'
    )
    fireEvent.change(iosName, { target: { value: 'iPhone 16' } })
    await act(async () => {
      fireEvent.blur(iosName)
    })
    const androidVersion = within(screen.getByRole('group', { name: 'Android' })).getByLabelText(
      'OS version'
    )
    fireEvent.change(androidVersion, { target: { value: '15' } })
    await act(async () => {
      fireEvent.blur(androidVersion)
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'ios',
      edit: { deviceName: 'iPhone 16' }
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'android',
      edit: { platformVersion: '15' }
    })
  })

  it('marks only the platform that runs as missing its app file', async () => {
    api.checkMobileReady.mockResolvedValue(noApp('RaiderTestApp.app'))
    await renderSection()
    expect(
      within(screen.getByRole('group', { name: 'iPhone (iOS)' })).getByText(
        "Raider can't find this file."
      )
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('group', { name: 'Android' })).queryByText(
        "Raider can't find this file."
      )
    ).not.toBeInTheDocument()
  })
})

describe('DeviceSettings, app file', () => {
  it('asks for the app file and flags the path when the check cannot find it', async () => {
    api.checkMobileReady.mockResolvedValue(noApp('RaiderTestApp.app'))
    await renderSection()
    expect(screen.getByText('Choose the app file to test before running.')).toBeInTheDocument()
    expect(screen.getByText("Raider can't find this file.")).toBeInTheDocument()
  })

  it('describes the field by both its problem and its tooltip', async () => {
    api.checkMobileReady.mockResolvedValue(noApp('RaiderTestApp.app'))
    await renderSection()
    const input = screen.getByLabelText('App file')
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Tab' })
      input.focus()
    })
    expect(input).toHaveAccessibleDescription(
      `Raider can't find this file. ${screen.getByRole('tooltip').textContent}`
    )
  })

  it('asks for the app file when none is set, without flagging an empty field', async () => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'ios',
      runOn: 'ios',
      ios: { ...iosFields, app: '' }
    })
    api.checkMobileReady.mockResolvedValue(noApp(''))
    await renderSection()
    expect(screen.getByText('Choose the app file to test before running.')).toBeInTheDocument()
    expect(screen.queryByText("Raider can't find this file.")).not.toBeInTheDocument()
  })

  it.each([
    ['ready', READY],
    [
      'Appium not running',
      {
        ready: false,
        checks: [
          { id: 'appium', ok: false, detail: '' },
          { id: 'app', ok: true, detail: 'a.app' }
        ]
      }
    ],
    ['check failed', { error: "Couldn't check this project." }]
  ])('treats the app as present when the check says %s', async (_name, result) => {
    api.checkMobileReady.mockResolvedValue(result)
    await renderSection()
    expect(
      screen.queryByText('Choose the app file to test before running.')
    ).not.toBeInTheDocument()
    expect(screen.queryByText("Raider can't find this file.")).not.toBeInTheDocument()
  })

  it('fills in and saves the file picked with Choose…, then checks again', async () => {
    api.checkMobileReady.mockResolvedValueOnce(noApp('RaiderTestApp.app')).mockResolvedValue(READY)
    api.chooseAppFile.mockResolvedValue({ path: 'builds/My App.app' })
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    })
    expect(api.chooseAppFile).toHaveBeenCalledWith(PROJECT, 'ios')
    expect(screen.getByLabelText('App file')).toHaveValue('builds/My App.app')
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { app: 'builds/My App.app' }
    })
    expect(api.checkMobileReady).toHaveBeenCalledTimes(2)
    expect(screen.queryByText("Raider can't find this file.")).not.toBeInTheDocument()
    expect(
      screen.queryByText('Choose the app file to test before running.')
    ).not.toBeInTheDocument()
  })

  it('says to pick an app file when a plain folder was chosen', async () => {
    api.chooseAppFile.mockResolvedValue({ error: 'not-an-app' })
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    })
    expect(toastError).toHaveBeenCalledWith('Choose an .app or .ipa file.')
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it.each([
    ['returns an error', (): void => void api.chooseAppFile.mockResolvedValue({ error: 'boom' })],
    ['throws', (): void => void api.chooseAppFile.mockRejectedValue(new Error('ipc down'))]
  ])('says the picker could not open when the dialog %s', async (_name, arrange) => {
    arrange()
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    })
    expect(toastError).toHaveBeenCalledWith("Raider couldn't choose the app file.")
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it('saves nothing when Choose… is cancelled', async () => {
    api.chooseAppFile.mockResolvedValue({ cancelled: true })
    await renderSection()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    })
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
    expect(screen.getByLabelText('App file')).toHaveValue('RaiderTestApp.app')
  })

  it('picks with the Android filters for the Android group', async () => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'cross_platform',
      runOn: 'ios',
      ios: iosFields,
      android: androidFields
    })
    api.chooseAppFile.mockResolvedValue({ path: 'builds/app.apk' })
    await renderSection()
    const android = screen.getByRole('group', { name: 'Android' })
    await act(async () => {
      fireEvent.click(within(android).getByRole('button', { name: 'Choose…' }))
    })
    expect(api.chooseAppFile).toHaveBeenCalledWith(PROJECT, 'android')
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'android',
      edit: { app: 'builds/app.apk' }
    })
  })

  it('checks again after a typed app file saves', async () => {
    await renderSection()
    const input = screen.getByLabelText('App file')
    fireEvent.change(input, { target: { value: 'other.app' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    expect(api.checkMobileReady).toHaveBeenCalledTimes(2)
  })
})

describe('DeviceSettings, read error', () => {
  it('shows the read-error line and no inputs', async () => {
    api.getDeviceSettings.mockResolvedValue({ error: 'The device settings could not be read.' })
    await renderSection()
    expect(
      screen.getByText("Raider couldn't read this project's device settings.")
    ).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText('The device settings could not be read.')).not.toBeInTheDocument()
  })

  it('shows the read-error line when the call throws', async () => {
    api.getDeviceSettings.mockRejectedValue(new Error('ipc down'))
    await renderSection()
    expect(
      screen.getByText("Raider couldn't read this project's device settings.")
    ).toBeInTheDocument()
  })
})

describe('DeviceSettings, focusRef', () => {
  it('points at the App file field of the platform that runs', async () => {
    api.getDeviceSettings.mockResolvedValue({
      platform: 'cross_platform',
      runOn: 'android',
      ios: iosFields,
      android: androidFields
    })
    const ref = createRef<HTMLElement>()
    await renderSection(ref)
    const android = screen.getByRole('group', { name: 'Android' })
    expect(ref.current).toBe(within(android).getByLabelText('App file'))
  })

  it('points at the Device heading when the settings cannot be read', async () => {
    api.getDeviceSettings.mockResolvedValue({ error: 'x' })
    const ref = createRef<HTMLElement>()
    await renderSection(ref)
    expect(ref.current).toBe(screen.getByRole('heading', { name: 'Device settings' }))
    await waitFor(() => expect(ref.current).toHaveAttribute('tabindex', '-1'))
  })
})

describe('DeviceSettings, devices on this computer', () => {
  const seventeen = { os: 'ios', id: 'U1', name: 'iPhone 17', version: '26.0' }
  const saved = { os: 'ios', id: 'U2', name: 'iPhone 15', version: '17.0' }

  it('offers them with their version, and saves name and version together', async () => {
    api.listMobileDevices.mockResolvedValue([seventeen, saved])
    await renderSection()
    const select = screen.getByLabelText('Device')
    expect(select).toHaveDisplayValue('iPhone 15 · 17.0')
    // The device is in the list, so no name field is needed
    expect(screen.queryByLabelText('Device name')).not.toBeInTheDocument()
    await act(async () => {
      fireEvent.change(select, { target: { value: 'U1' } })
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledTimes(1)
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { deviceName: 'iPhone 17', platformVersion: '26.0' }
    })
    expect(select).toHaveDisplayValue('iPhone 17 · 26.0')
    expect(screen.getByLabelText('OS version')).toHaveValue('26.0')
  })

  it('stays on the saved device when the pick could not be saved', async () => {
    api.listMobileDevices.mockResolvedValue([seventeen, saved])
    api.saveDeviceSettings.mockResolvedValue({ error: 'x' })
    await renderSection()
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'U1' } })
    })
    expect(screen.getByLabelText('Device')).toHaveDisplayValue('iPhone 15 · 17.0')
  })

  it('clears the version for a device whose version is not known, and asks for it', async () => {
    api.listMobileDevices.mockResolvedValue([{ ...seventeen, version: '' }])
    await renderSection()
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'U1' } })
    })
    expect(api.saveDeviceSettings).toHaveBeenCalledWith(PROJECT, {
      block: 'top',
      edit: { deviceName: 'iPhone 17', platformVersion: '' }
    })
    expect(screen.getByLabelText('Device')).toHaveDisplayValue('iPhone 17')
    expect(screen.getByLabelText('OS version')).toHaveAccessibleDescription(
      "Enter this device's OS version."
    )
  })

  it('keeps what is being typed when the list arrives', async () => {
    let arrive!: (devices: unknown[]) => void
    api.listMobileDevices.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    await renderSection()
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'My ph' } })
    await act(async () => arrive([saved]))
    expect(screen.getByLabelText('Device name')).toHaveValue('My ph')
  })

  it('still lets a name be typed', async () => {
    api.listMobileDevices.mockResolvedValue([saved])
    await renderSection()
    fireEvent.change(screen.getByLabelText('Device'), { target: { value: 'type-name' } })
    expect(screen.getByLabelText('Device name')).toHaveValue('iPhone 15')
    expect(api.saveDeviceSettings).not.toHaveBeenCalled()
  })

  it('shows the name field for a saved device that is not on this computer', async () => {
    api.listMobileDevices.mockResolvedValue([seventeen])
    await renderSection()
    expect(screen.getByLabelText('Device')).toHaveDisplayValue('Type a name…')
    expect(screen.getByLabelText('Device name')).toHaveValue('iPhone 15')
  })

  it.each([
    ['there are none', (): void => void api.listMobileDevices.mockResolvedValue([])],
    [
      'they cannot be listed',
      (): void => void api.listMobileDevices.mockRejectedValue(new Error('x'))
    ]
  ])('says so without an error when %s, and a name can be typed', async (_name, arrange) => {
    arrange()
    await renderSection()
    expect(
      screen.getByText(/Raider found no iPhone simulators on this computer/)
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Device')).toBeDisabled()
    expect(screen.getByLabelText('Device name')).toBeEnabled()
    expect(toastError).not.toHaveBeenCalled()
  })
})
