import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import Tooltip from '@components/Tooltip'
import Button from '@components/Button'
import { editableValue, findsWithValue, withValue } from '@shared/stepFixes'
import type { Step } from '@shared/types/step'

interface EditValueFormProps {
  step: Step
  /** What the page showed instead, when the failure said */
  actualValue?: string
  /** The value to start with, when the step's own was already corrected here */
  startValue?: string
  onSave(step: Step): void
  /** Picks the element again for the corrected step, when its text is what it was found by */
  onRePick?: (step: Step) => void
  onCancel(): void
}

/** Corrects the value a failed step typed, expected or visited. */
const EditValueForm: React.FC<EditValueFormProps> = ({
  step,
  actualValue,
  startValue,
  onSave,
  onRePick,
  onCancel
}) => {
  const { t } = useTranslation()
  const original = editableValue(step) ?? ''
  const [value, setValue] = useState(startValue ?? original)
  // The element can't be found by its old text once it shows this one
  const rePick = findsWithValue(step, value) ? undefined : onRePick
  // Nothing changed: there is nothing to save
  const submit = (): void =>
    value === original ? onCancel() : (rePick ?? onSave)(withValue(step, value))

  return (
    <div
      data-testid="edit-value-form"
      className="my-1 ml-6 rounded border border-neutral-bdr bg-white p-2 space-y-2"
    >
      {step.kind === 'assert' && actualValue !== undefined && (
        <div className="flex items-center gap-2 text-sm text-neutral-dark">
          <span>
            {t(step.element?.os ? 'failedStep.appShowed' : 'failedStep.pageShowed', {
              actual: actualValue
            })}
          </span>
          <Tooltip content={t('tooltips.failedStep.useThis')} position="bottom">
            <button
              type="button"
              className="text-xs font-medium text-ruby hover:underline"
              onClick={() => setValue(actualValue)}
            >
              {t('failedStep.useThis')}
            </button>
          </Tooltip>
        </div>
      )}
      <Tooltip content={t('tooltips.failedStep.value')} position="bottom" className="flex w-full">
        <input
          aria-label={t('failedStep.value')}
          className="block w-full px-3 py-1 border border-neutral-bdr rounded text-sm focus:ring-ruby focus:border-ruby"
          value={value}
          autoFocus
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onCancel()
          }}
        />
      </Tooltip>
      <div className="flex gap-2">
        <Tooltip
          content={t(rePick ? 'tooltips.failedStep.rePick' : 'tooltips.failedStep.save')}
          position="bottom"
        >
          <Button type="primary" className="min-w-0 !px-3 !py-1" onClick={submit}>
            {t(rePick ? 'failedStep.rePick' : 'failedStep.save')}
          </Button>
        </Tooltip>
        <Button type="secondary" className="min-w-0 !px-3 !py-1" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  )
}

export default EditValueForm
