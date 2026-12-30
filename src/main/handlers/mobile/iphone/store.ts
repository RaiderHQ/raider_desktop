// Which iPhone each project uses, and what Raider put on it: one small file of this computer.

import { readFile } from 'fs/promises'
import { join, resolve } from 'path'
import { app } from 'electron'
import type { IphoneChoice } from '@shared/types/iphone'
import { serialize, writeFileAtomic } from '../../tests/sidecar'
import { isRecord } from './devicectl'

/** A copy of an app that Raider installed */
export interface Installed {
  fingerprint: string
  /** Where iOS put it, which is another place after every install, whoever does it */
  place: string
}

interface Stored {
  projects: Record<string, IphoneChoice>
  installed: Record<string, Installed>
}

const queues = new Map<string, Promise<unknown>>()
const file = (): string => join(app.getPath('userData'), 'iphones.json')

function asChoice(value: unknown): IphoneChoice | null {
  if (!isRecord(value)) return null
  const { udid, name, team, fresh, freshApp } = value
  if (typeof udid !== 'string' || !udid || typeof name !== 'string') return null
  // Only an exact true may ever delete anything
  return {
    udid,
    name,
    fresh: fresh === true,
    ...(typeof freshApp === 'string' && { freshApp }),
    ...(typeof team === 'string' && { team })
  }
}

const asInstalled = (value: unknown): Installed | null =>
  isRecord(value) && typeof value.fingerprint === 'string' && typeof value.place === 'string'
    ? { fingerprint: value.fingerprint, place: value.place }
    : null

function entries<T>(value: unknown, read: (entry: unknown) => T | null): Record<string, T> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]): Array<[string, T]> => {
      const kept = read(entry)
      return kept ? [[key, kept]] : []
    })
  )
}

/** Throws when there is a file that can't be read: a run must not go on as if nothing was chosen */
async function readStore(): Promise<Stored> {
  let body: string
  try {
    body = await readFile(file(), 'utf-8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { projects: {}, installed: {} }
  }
  let parsed: unknown = null
  try {
    parsed = JSON.parse(body)
  } catch {
    // Broken: starts over, which asks again before anything on a phone is replaced
  }
  const { projects, installed } = isRecord(parsed) ? parsed : {}
  return { projects: entries(projects, asChoice), installed: entries(installed, asInstalled) }
}

const change = (work: (stored: Stored) => void): Promise<void> =>
  serialize(queues, file(), async () => {
    const stored = await readStore()
    work(stored)
    await writeFileAtomic(file(), `${JSON.stringify(stored, null, 2)}\n`, { mode: 0o600 })
  })

export const chosenIphone = async (project: string): Promise<IphoneChoice | null> =>
  (await readStore()).projects[resolve(project)] ?? null

export const saveChoice = (project: string, choice: IphoneChoice | null): Promise<void> =>
  change(({ projects }) => {
    if (choice) projects[resolve(project)] = choice
    else delete projects[resolve(project)]
  })

const copyKey = (udid: string, bundleId: string): string => `${udid}/${bundleId}`

export const installedByRaider = async (
  udid: string,
  bundleId: string
): Promise<Installed | null> => (await readStore()).installed[copyKey(udid, bundleId)] ?? null

export const saveInstalled = (udid: string, bundleId: string, copy: Installed): Promise<void> =>
  change(({ installed }) => {
    installed[copyKey(udid, bundleId)] = copy
  })
