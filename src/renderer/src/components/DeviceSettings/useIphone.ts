import { useCallback, useEffect, useRef, useState } from 'react'
import type { IphoneChange, IphoneSettings } from '@shared/types/iphone'
import type { MobileOs } from '@shared/types/mobile'

export interface Iphone {
  /** Null while the computer is being asked, for Android, and when it can't be read */
  settings: IphoneSettings | null
  /** True when it was saved; `settings` then holds it */
  change: (change: IphoneChange) => Promise<boolean>
}

/** The real iPhones on this computer, and the one this project's tests run on. */
export function useIphone(projectPath: string, os: MobileOs): Iphone {
  const [settings, setSettings] = useState<IphoneSettings | null>(null)

  // Counts what was asked: an older answer must not undo what was changed since
  const asked = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const mine = ++asked.current
    try {
      const result = await window.api.getIphoneSettings(projectPath)
      // After a failure the last answer stays: a chosen iPhone doesn't stop being chosen
      if (mine === asked.current && !('error' in result)) setSettings(result)
    } catch (error) {
      console.error('Reading the iPhones failed:', error)
    }
  }, [projectPath])

  useEffect(() => {
    if (os !== 'ios') return
    setSettings(null)
    const refresh = (): void => void load()
    refresh()
    // A phone is plugged in, or a setting on it is changed, while another window is in front
    window.addEventListener('focus', refresh)
    return (): void => {
      // Whatever is still on its way is about another project
      asked.current++
      window.removeEventListener('focus', refresh)
    }
  }, [os, load])

  const change = async (wanted: IphoneChange): Promise<boolean> => {
    asked.current++
    try {
      if ('error' in (await window.api.saveIphoneChoice(projectPath, wanted))) return false
    } catch (error) {
      console.error('Saving the iPhone failed:', error)
      return false
    }
    await load()
    return true
  }

  return { settings, change }
}
