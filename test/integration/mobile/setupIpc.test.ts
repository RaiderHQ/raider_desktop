// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: (): string => '/data' } }))
vi.mock('../../../src/main/handlers/run/runner', () => ({ isRunActive: vi.fn(() => false) }))
vi.mock('../../../src/main/handlers/mobile/setupAppium', () => ({
  setUpAppium: vi.fn(async () => ({ ok: true })),
  isSettingUp: vi.fn(),
  platformsToInstall: vi.fn(),
  setupInfo: vi.fn()
}))

import setActiveProject from '../../../src/main/handlers/project/setActiveProject'
import { setPhoneRecording } from '../../../src/main/handlers/mobile/recorder/active'
import { isRunActive } from '../../../src/main/handlers/run/runner'
import { setUpAppium } from '../../../src/main/handlers/mobile/setupAppium'
import { setUpAppiumHandler } from '../../../src/main/handlers/mobile/setupIpc'

let project: string
beforeEach(async () => {
  vi.clearAllMocks()
  project = await mkdtemp(join(tmpdir(), 'setup-ipc-'))
  await mkdir(join(project, 'config'))
  await writeFile(
    join(project, 'config', 'capabilities.yml'),
    "platformName: iOS\nappium:options:\n  deviceName: 'iPhone 17'\n"
  )
  await setActiveProject(project)
})

describe("'set-up-appium'", () => {
  it('sets up what the open project needs', async () => {
    expect(await setUpAppiumHandler(project)).toEqual({ ok: true })
    expect(vi.mocked(setUpAppium).mock.calls[0][0].needed).toEqual(['ios'])
  })

  it('refuses during a run, which may be using the Appium it replaces', async () => {
    vi.mocked(isRunActive).mockReturnValueOnce(true)
    expect(await setUpAppiumHandler(project)).toEqual({ error: 'busy' })
    expect(setUpAppium).not.toHaveBeenCalled()
  })

  it('refuses while a phone is recorded', async () => {
    setPhoneRecording(true)
    try {
      expect(await setUpAppiumHandler(project)).toEqual({ error: 'busy' })
      expect(setUpAppium).not.toHaveBeenCalled()
    } finally {
      setPhoneRecording(false)
    }
  })

  it('refuses a project that is not open', async () => {
    expect(await setUpAppiumHandler('/elsewhere')).toEqual({ error: 'failed' })
    expect(setUpAppium).not.toHaveBeenCalled()
  })
})
