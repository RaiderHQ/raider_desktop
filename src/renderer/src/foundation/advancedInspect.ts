const KEY = 'inspectAdvancedOpen'

/** Whether Advanced was left open in Inspect, on this computer */
export function isAdvancedOpen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function rememberAdvanced(open: boolean): void {
  try {
    if (open) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    // Storage is unavailable: it is closed again next time
  }
}
