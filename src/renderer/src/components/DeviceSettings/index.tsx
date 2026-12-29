import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import SegmentedControl from '@components/SegmentedControl'
import useProjectStore from '@foundation/Stores/projectStore'
import { useMobileStore } from '@foundation/Stores/mobileStore'
import type {
  DeviceEdit,
  DeviceSettings as Settings,
  DeviceSettingsChange,
  MobileOs
} from '@shared/types/mobile'
import DeviceGroup from './DeviceGroup'

interface DeviceSettingsProps {
  projectPath: string
  /** Set on the App file field of the platform that runs, or on the heading when nothing can be read */
  appFileRef?: React.Ref<HTMLElement>
}

/** A mobile project's device settings: which phone, its system version and the app to test. */
const DeviceSettings: React.FC<DeviceSettingsProps> = ({ projectPath, appFileRef }) => {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  // Only a missing app is this section's concern; the checklist and the run panel tell the rest
  const appMissing = useMobileStore(
    ({ readiness }) =>
      readiness?.projectPath === projectPath &&
      readiness.checks.some(({ id, ok }) => id === 'app' && !ok)
  )

  const otherDevice = useMobileStore(
    ({ readiness }) => readiness?.projectPath === projectPath && readiness.otherDevice === true
  )

  // An answer that arrives after the user switched projects is about the old one
  const isCurrentProject = useCallback(
    (): boolean => useProjectStore.getState().projectPath === projectPath,
    [projectPath]
  )

  const check = useCallback(
    (): Promise<void> => useMobileStore.getState().refresh(projectPath),
    [projectPath]
  )

  useEffect(() => {
    let current = true
    const load = async (): Promise<void> => {
      try {
        const result = await window.api.getDeviceSettings(projectPath)
        if (!current) return
        if ('error' in result) setReadFailed(true)
        else setSettings(result)
      } catch {
        if (current) setReadFailed(true)
      }
    }
    void load()
    // Overview's checklist has usually asked already
    if (useMobileStore.getState().readiness?.projectPath !== projectPath) void check()
    return (): void => {
      current = false
    }
  }, [projectPath, check])

  const save = async (change: DeviceSettingsChange): Promise<boolean> => {
    let saved = false
    try {
      saved = !('error' in (await window.api.saveDeviceSettings(projectPath, change)))
    } catch (error) {
      console.error('Saving the device settings failed:', error)
    }
    if (!isCurrentProject()) return false
    if (saved) toast.success(t('device.saved'), { id: 'device-saved' })
    else toast.error(t('device.saveFailed'))
    return saved
  }

  const saveFields = async (os: MobileOs, edit: DeviceEdit): Promise<boolean> => {
    const block = settings?.platform === 'cross_platform' ? os : 'top'
    if (!(await save({ block, edit }))) return false
    setSettings((now) => {
      const fields = now?.[os]
      return now && fields ? { ...now, [os]: { ...fields, ...edit } } : now
    })
    void check()
    return true
  }

  const saveRunOn = async (runOn: MobileOs): Promise<void> => {
    const previous = settings?.runOn
    if (previous === undefined || previous === runOn) return
    setSettings((now) => now && { ...now, runOn })
    if (await save({ runOn })) void check()
    else setSettings((now) => now && { ...now, runOn: previous })
  }

  if (!settings && !readFailed) return null
  const both = settings?.platform === 'cross_platform'

  return (
    <section className="space-y-2" data-testid="device-settings">
      <h3
        ref={readFailed ? (appFileRef as React.Ref<HTMLHeadingElement>) : undefined}
        tabIndex={readFailed ? -1 : undefined}
        className="text-sm font-semibold text-neutral-dark focus:outline-none"
      >
        {t('device.title')}
      </h3>
      {readFailed && <p className="text-sm text-neutral-dk">{t('device.readError')}</p>}
      {settings && appMissing && (
        <p className="text-sm text-status-err" data-testid="device-choose-app-prompt">
          {t('device.chooseAppPrompt')}
        </p>
      )}
      {settings && both && (
        <SegmentedControl
          label={t('device.runOn')}
          tooltip={t('tooltips.files.runOn')}
          options={[
            { value: 'ios', label: t('device.ios') },
            { value: 'android', label: t('device.android') }
          ]}
          value={settings.runOn}
          onChange={(runOn) => void saveRunOn(runOn)}
          testId="device-run-on"
        />
      )}
      {settings?.runOn === null && (
        <p className="text-sm text-status-err">{t('device.chooseRunOn')}</p>
      )}
      {settings &&
        (['ios', 'android'] as const).map((os) => {
          const fields = settings[os]
          const active = settings.runOn === os
          return (
            fields && (
              <DeviceGroup
                key={os}
                projectPath={projectPath}
                os={os}
                fields={fields}
                titled={both}
                appMissing={active && appMissing && fields.app !== ''}
                otherDevice={active && otherDevice}
                appFileRef={active ? appFileRef : undefined}
                onSave={(edit) => saveFields(os, edit)}
                onAppChosen={check}
              />
            )
          )
        })}
    </section>
  )
}

export default DeviceSettings
