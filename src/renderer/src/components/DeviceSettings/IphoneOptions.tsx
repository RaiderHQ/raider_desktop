import React, { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ConfirmationModal from '@components/ConfirmationModal'
import ToggleSwitch from '@components/ToggleSwitch'
import Tooltip from '@components/Tooltip'
import type { IphoneChange, IphoneChoice, IphoneSettings } from '@shared/types/iphone'

interface IphoneOptionsProps {
  settings: IphoneSettings
  chosen: IphoneChoice
  onChange: (change: IphoneChange) => void
}

/** What there is to know and to choose about tests on a real iPhone. */
const IphoneOptions: React.FC<IphoneOptionsProps> = ({ settings, chosen, onChange }) => {
  const { t } = useTranslation()
  const id = useId()
  const [confirming, setConfirming] = useState(false)
  const { teams, app, picturesShowOtherApps } = settings
  // A yes for another app than the project's own now doesn't count
  const fresh = chosen.fresh && (!app || chosen.freshApp === app.id)
  return (
    <div className="space-y-2 text-xs text-neutral-dk" data-testid="iphone-options">
      <p>{t('device.iphone.onlyHere')}</p>
      {teams.length > 1 && (
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-team`} className="text-sm font-medium text-neutral-dk">
            {t('device.iphone.team')}
          </label>
          <Tooltip content={t('tooltips.files.iphoneTeam')} position="bottom">
            <select
              id={`${id}-team`}
              value={teams.some((team) => team.id === chosen.team) ? chosen.team : ''}
              onChange={(e) => onChange({ team: e.target.value })}
              className="border border-neutral-bdr rounded px-3 py-1 text-sm"
              data-testid="iphone-team"
            >
              <option value="" disabled>
                {t('device.iphone.chooseTeam')}
              </option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {`${team.name} (${team.id})`}
                </option>
              ))}
            </select>
          </Tooltip>
        </div>
      )}
      <ToggleSwitch
        label={t('device.iphone.fresh')}
        checked={fresh}
        disabled={!app && !fresh}
        onChange={(on) => (on ? setConfirming(true) : onChange({ fresh: false }))}
        description={t(fresh ? 'device.iphone.freshOn' : 'device.iphone.freshOff')}
        tooltip={t('tooltips.files.iphoneFresh')}
        testId="iphone-fresh"
      />
      <p>{t(picturesShowOtherApps ? 'device.iphone.pictures' : 'device.iphone.picturesChecked')}</p>
      {confirming && (
        <ConfirmationModal
          title={t('device.iphone.confirmTitle')}
          message={t('device.iphone.confirmMessage', {
            phone: chosen.name,
            app: app?.name
          })}
          confirmLabel={t('device.iphone.confirm')}
          cancelLabel={t('common.cancel')}
          onConfirm={() => {
            setConfirming(false)
            onChange({ fresh: true, app: app?.id })
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  )
}

export default IphoneOptions
