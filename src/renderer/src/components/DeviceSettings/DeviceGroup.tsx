import React, { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import Tooltip from '@components/Tooltip'
import useProjectStore from '@foundation/Stores/projectStore'
import type { IphoneChange } from '@shared/types/iphone'
import type { DeviceEdit, DeviceFields, MobileDevice, MobileOs } from '@shared/types/mobile'
import IphoneOptions from './IphoneOptions'
import { useIphone } from './useIphone'

interface DeviceGroupProps {
  projectPath: string
  os: MobileOs
  fields: DeviceFields
  /** Names the platform, for a project that has both */
  titled: boolean
  /** The app file is set, but it isn't there */
  appMissing: boolean
  /** The project's file names another device, and the tests run on that one */
  otherDevice: boolean
  appFileRef?: React.Ref<HTMLElement>
  /** True when the change was written; `fields` then holds it */
  onSave: (edit: DeviceEdit) => Promise<boolean>
  /** A file was picked, which may exist now even when its path is the saved one */
  onAppChosen: () => void
}

const TYPE_NAME = 'type-name'
// Before a real iPhone's id, which could otherwise be taken for a simulator's
const IPHONE = 'iphone:'
const labelClass = 'text-sm font-medium text-neutral-dk whitespace-nowrap'
const inputClass = 'border border-neutral-bdr rounded px-2 py-1 text-sm'

interface TextFieldProps {
  id: string
  value: string
  onSave: (value: string) => Promise<boolean>
  className: string
  testId: string
  inputRef?: React.Ref<HTMLInputElement>
  /** Someone started to type */
  onEdit?: () => void
  /** Id of the text that says what is wrong with the value */
  errorId?: string
  /** Set by the Tooltip around it while that shows */
  'aria-describedby'?: string
}

/** Saves on Enter and on leaving the field; an emptied field goes back to the saved value. */
const TextField: React.FC<TextFieldProps> = ({
  id,
  value,
  onSave,
  className,
  testId,
  inputRef,
  onEdit,
  errorId,
  'aria-describedby': describedBy
}) => {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  // Enter, then leaving the field while that save is on its way, saves once
  const sending = useRef<string | null>(null)

  const commit = async (): Promise<void> => {
    const next = draft.trim()
    if (next === '' || next === value) {
      setDraft(value)
      return
    }
    if (sending.current === next) return
    sending.current = next
    await onSave(next)
    sending.current = null
  }

  return (
    <input
      type="text"
      id={id}
      ref={inputRef}
      value={draft}
      spellCheck={false}
      onChange={(e) => {
        setDraft(e.target.value)
        onEdit?.()
      }}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void commit()
      }}
      aria-invalid={errorId ? true : undefined}
      aria-describedby={[errorId, describedBy].filter(Boolean).join(' ') || undefined}
      className={className}
      data-testid={testId}
    />
  )
}

/** One platform's device, OS version and app file. */
const DeviceGroup: React.FC<DeviceGroupProps> = ({
  projectPath,
  os,
  fields,
  titled,
  appMissing,
  otherDevice,
  appFileRef,
  onSave,
  onAppChosen
}) => {
  const { t } = useTranslation()
  const id = useId()
  // Null while the computer is being asked, which can take some seconds the first time
  const [devices, setDevices] = useState<MobileDevice[] | null>(null)
  // "Type a name…" was picked, so the name field shows even for a device in the list
  const [typing, setTyping] = useState(false)
  const { settings: iphone, change: changeIphone } = useIphone(projectPath, os)
  const chosen = iphone?.chosen ?? null
  const phones = iphone?.phones ?? []

  useEffect(() => {
    let current = true
    window.api
      .listMobileDevices(os)
      .catch((error: unknown) => {
        console.error('Listing the devices failed:', error)
        return []
      })
      .then((found) => {
        if (current) setDevices(found)
      })
    return (): void => {
      current = false
    }
  }, [os])

  const listed = devices?.find(
    ({ name, version }) =>
      name === fields.deviceName && (version === '' || version === fields.platformVersion)
  )
  const showName = !chosen && (typing || !listed)
  // An emulator whose version the computer doesn't tell
  const versionMissing = fields.deviceName !== '' && fields.platformVersion === ''

  const saveIphone = async (change: IphoneChange): Promise<boolean> => {
    const saved = await changeIphone(change)
    if (useProjectStore.getState().projectPath !== projectPath) return false
    if (saved) toast.success(t('device.saved'), { id: 'device-saved' })
    else toast.error(t('device.saveFailed'))
    // What a run needs is something else now
    if (saved) onAppChosen()
    return saved
  }

  const pickDevice = async (choice: string): Promise<void> => {
    if (choice.startsWith(IPHONE)) {
      setTyping(false)
      await saveIphone({ udid: choice.slice(IPHONE.length) })
      return
    }
    // Not known yet counts as chosen: the tests would go on using the iPhone
    if (os === 'ios' && (chosen || !iphone) && !(await saveIphone({ udid: null }))) return
    const device = devices?.find((entry) => entry.id === choice)
    setTyping(!device)
    if (!device) return
    void onSave({ deviceName: device.name, platformVersion: device.version })
  }

  const chooseApp = async (): Promise<void> => {
    let result: Awaited<ReturnType<typeof window.api.chooseAppFile>>
    try {
      result = await window.api.chooseAppFile(projectPath, os)
    } catch (error) {
      result = { error: String(error) }
    }
    if ('cancelled' in result || useProjectStore.getState().projectPath !== projectPath) return
    if ('error' in result) {
      const notAnApp = result.error === 'not-an-app'
      toast.error(notAnApp ? t(`device.notAnApp.${os}`) : t('device.chooseFailed'))
      return
    }
    if (result.path === fields.app) onAppChosen()
    else await onSave({ app: result.path })
  }

  const options = devices?.map((device) => (
    <option key={device.id} value={device.id}>
      {[device.name, device.version].filter(Boolean).join(' · ')}
    </option>
  ))

  const fieldsRow = (
    <div className="flex items-start gap-4 flex-wrap">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-device`} className={labelClass}>
          {t('device.device')}
        </label>
        <Tooltip content={t('tooltips.files.device')} position="bottom">
          <select
            id={`${id}-device`}
            value={chosen ? IPHONE + chosen.udid : showName || !listed ? TYPE_NAME : listed.id}
            disabled={!chosen && phones.length === 0 && (!devices || devices.length === 0)}
            onChange={(e) => void pickDevice(e.target.value)}
            className="border border-neutral-bdr rounded px-3 py-1 text-sm min-w-[14rem]"
            data-testid={`device-${os}-select`}
          >
            {phones.length > 0 || chosen ? (
              <>
                <optgroup label={t('device.group.iphones')}>
                  {chosen && !phones.some(({ udid }) => udid === chosen.udid) && (
                    <option value={IPHONE + chosen.udid}>
                      {t('device.iphone.notConnected', { name: chosen.name })}
                    </option>
                  )}
                  {phones.map(({ udid, name, model, version }) => (
                    <option key={udid} value={IPHONE + udid}>
                      {[name, model, version].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t('device.group.simulators')}>{options}</optgroup>
              </>
            ) : (
              options
            )}
            <option value={TYPE_NAME}>
              {devices ? t('device.typeName') : t('device.looking')}
            </option>
          </select>
        </Tooltip>
        {devices?.length === 0 && !chosen && (
          <span className="text-xs text-neutral-md max-w-[16rem]">
            {t(`device.noneFound.${os}`)}
          </span>
        )}
        {otherDevice && (
          <span
            className="text-xs text-neutral-dk max-w-[16rem]"
            data-testid={`device-${os}-other`}
          >
            {t('mobileSetup.otherDevice')}
          </span>
        )}
      </div>
      {showName && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className={labelClass}>
            {t('device.deviceName')}
          </label>
          <Tooltip content={t('tooltips.files.deviceName')} position="bottom">
            <TextField
              id={`${id}-name`}
              value={fields.deviceName}
              onSave={(deviceName) => onSave({ deviceName })}
              // The device list can arrive now, and must not take the field away
              onEdit={() => setTyping(true)}
              className={`${inputClass} w-48`}
              testId={`device-${os}-name`}
            />
          </Tooltip>
        </div>
      )}
      {!chosen && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-version`} className={labelClass}>
            {t('device.osVersion')}
          </label>
          <Tooltip content={t('tooltips.files.osVersion')} position="bottom">
            <TextField
              id={`${id}-version`}
              value={fields.platformVersion}
              onSave={(platformVersion) => onSave({ platformVersion })}
              className={`${inputClass} w-20`}
              errorId={versionMissing ? `${id}-version-missing` : undefined}
              testId={`device-${os}-version`}
            />
          </Tooltip>
          {versionMissing && (
            <span id={`${id}-version-missing`} className="text-xs text-status-err max-w-[12rem]">
              {t('device.enterVersion')}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1 flex-1 min-w-[16rem]">
        <label htmlFor={`${id}-app`} className={labelClass}>
          {t('device.appFile')}
        </label>
        <div className="flex items-center gap-2">
          <Tooltip content={t('tooltips.files.appFile')} position="bottom" className="flex-1">
            <TextField
              id={`${id}-app`}
              inputRef={appFileRef as React.Ref<HTMLInputElement>}
              value={fields.app}
              onSave={(app) => onSave({ app })}
              errorId={appMissing ? `${id}-app-missing` : undefined}
              className={`w-full border rounded px-2 py-1 text-sm ${
                appMissing ? 'border-status-err' : 'border-neutral-bdr'
              }`}
              testId={`device-${os}-app`}
            />
          </Tooltip>
          <Tooltip content={t('tooltips.files.chooseApp')} position="bottom">
            <button
              type="button"
              onClick={() => void chooseApp()}
              className="px-3 py-1 text-sm font-medium text-neutral-dk border border-neutral-bdr rounded hover:bg-neutral-lt transition-colors"
              data-testid={`device-${os}-choose`}
            >
              {t('device.choose')}
            </button>
          </Tooltip>
        </div>
        {appMissing && (
          <span id={`${id}-app-missing`} className="text-xs text-status-err">
            {t('device.fileMissing')}
          </span>
        )}
      </div>
    </div>
  )

  const body = (
    <div className="space-y-2">
      {fieldsRow}
      {iphone && chosen && (
        <IphoneOptions
          settings={iphone}
          chosen={chosen}
          onChange={(change) => void saveIphone(change)}
        />
      )}
    </div>
  )

  if (!titled) return body
  return (
    <fieldset className="border-t border-neutral-bdr pt-2">
      <legend className="text-xs font-semibold uppercase tracking-wider text-neutral-dk pr-2">
        {t(`device.${os}`)}
      </legend>
      {body}
    </fieldset>
  )
}

export default DeviceGroup
