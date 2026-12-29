/** `run` tells apart the files that one run after the other puts in the same place */
export const toMediaUrl = (absPath: string, run?: string): string =>
  `raider-media://file/${encodeURIComponent(absPath)}${run ? `?run=${encodeURIComponent(run)}` : ''}`
