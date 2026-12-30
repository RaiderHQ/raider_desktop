// The Apple teams this computer can sign for. Only reads the keychain; nothing is created there
// or in anyone's Apple account.

import { X509Certificate } from 'crypto'
import type { IphoneTeam } from '@shared/types/iphone'
import { systemProgram, type DeviceTools } from '../tools'

const TEAM_ID = /^[A-Z0-9]{10}$/

const field = (subject: string, name: string): string =>
  subject
    .split('\n')
    .find((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? ''

/** `identities`: the certificates with a key, by fingerprint. `pems`: all of them. */
export function parseTeams(identities: string, pems: string): IphoneTeam[] {
  const usable = new Set(
    [...identities.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "Apple Development/gm)].map(([, id]) => id)
  )
  const teams = new Map<string, IphoneTeam>()
  for (const [pem] of pems.matchAll(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g
  )) {
    try {
      const certificate = new X509Certificate(pem)
      if (!usable.has(certificate.fingerprint.replaceAll(':', ''))) continue
      const id = field(certificate.subject, 'OU')
      if (TEAM_ID.test(id)) teams.set(id, { id, name: field(certificate.subject, 'O') || id })
    } catch {
      // Not a certificate Node can read
    }
  }
  return [...teams.values()]
}

export async function listTeams(tools: DeviceTools): Promise<IphoneTeam[]> {
  if (tools.platform !== 'darwin') return []
  const security = systemProgram('security')
  try {
    const [identities, pems] = await Promise.all([
      tools.run(security, ['find-identity', '-v', '-p', 'codesigning']),
      tools.run(security, ['find-certificate', '-a', '-c', 'Apple Development', '-p'])
    ])
    return parseTeams(identities, pems)
  } catch {
    // It fails when there is none
    return []
  }
}
