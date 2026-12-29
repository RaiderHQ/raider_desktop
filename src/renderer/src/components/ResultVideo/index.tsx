import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toMediaUrl } from '@foundation/mediaUrl'

interface ResultVideoProps {
  path: string
  /** Of the run that made it: the next run puts its video in the same place */
  finishedAt?: string
}

/** The video of a failed test. All of it fits on the page, as a phone's is much taller than wide. */
const ResultVideo: React.FC<ResultVideoProps> = ({ path, finishedAt }) => {
  const { t } = useTranslation()
  const src = toMediaUrl(path, finishedAt)
  const [unplayable, setUnplayable] = useState<string | null>(null)

  if (unplayable === src) {
    return (
      <p data-testid="result-video-unplayable" className="mt-2 text-sm text-neutral-dark">
        {t('testResults.videoUnplayable')}
      </p>
    )
  }
  return (
    <video
      key={src}
      controls
      preload="metadata"
      src={src}
      onError={() => setUnplayable(src)}
      data-testid="result-video"
      className="mt-2 max-h-[50vh] max-w-full rounded border border-neutral-bdr"
    />
  )
}

export default ResultVideo
