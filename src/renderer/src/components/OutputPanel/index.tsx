import React from 'react'
import { useTranslation } from 'react-i18next'
import { shownLog } from '@shared/failureReason'
import { foundText } from '@shared/foundText'
import type { Step } from '@shared/types/step'

interface OutputPanelProps {
  output: string
  /** Those of the test that ran: they tell whether it types a password */
  steps?: Step[]
}

const OutputPanel: React.FC<OutputPanelProps> = ({ output, steps = [] }) => {
  const { t } = useTranslation()

  const shown = (text: string): string => shownLog(foundText(text), steps, t('run.hiddenValue'))

  const formatOutput = (text: string): string => {
    try {
      const parsed = JSON.parse(text)
      if (parsed.summary && parsed.examples) {
        let formatted = `${t('recorder.outputPanel.title')}\n\n`
        parsed.examples.forEach(
          (example: {
            description: string
            status: string
            exception?: { message: string; backtrace?: string[] }
          }) => {
            formatted += `  - ${example.description}: ${example.status.toUpperCase()}\n`
            if (example.status === 'failed' && example.exception) {
              formatted += `    ${t('recorder.outputPanel.error')} ${shown(example.exception.message)}\n`
              if (example.exception.backtrace) {
                formatted += `    ${t('recorder.outputPanel.stackTrace')}\n`
                example.exception.backtrace.forEach((line) => {
                  formatted += `      ${line}\n`
                })
              }
            }
          }
        )
        formatted += `\n${parsed.summary_line}`
        return formatted
      }
      return shown(JSON.stringify(parsed, null, 2))
    } catch (error) {
      return shown(text)
    }
  }

  return (
    <div className="flex flex-col h-full">
      <pre className="w-full flex-grow p-2 mt-2 border rounded bg-black text-white border-neutral-dk resize-none text-sm overflow-auto whitespace-pre-wrap">
        {formatOutput(output) || t('recorder.outputPanel.placeholder')}
      </pre>
    </div>
  )
}

export default OutputPanel
