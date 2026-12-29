// Each project tests one app, mostly on one kind of phone: what the first session on it builds
// and installs is there for the next one.
const KEY = 'phoneUsedBefore'

const projects = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((path) => typeof path === 'string') : []
  } catch {
    return []
  }
}

/** Whether the app of this project was already open on a phone from here */
export const phoneUsedBefore = (projectPath: string | null): boolean =>
  !!projectPath && projects().includes(projectPath)

export function markPhoneUsed(projectPath: string | null): void {
  if (!projectPath || phoneUsedBefore(projectPath)) return
  try {
    localStorage.setItem(KEY, JSON.stringify([...projects(), projectPath].slice(-50)))
  } catch {
    // Storage is unavailable: the text simply shows again next time
  }
}
