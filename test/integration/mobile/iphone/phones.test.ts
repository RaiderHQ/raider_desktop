// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: (): string => '/data' } }))
import { parsePhones } from '../../../../src/main/handlers/mobile/iphone/phones'
import { causeOf } from '../../../../src/main/handlers/mobile/iphone/tryPhone'
import { parseTeams } from '../../../../src/main/handlers/mobile/iphone/teams'

const device = (
  hardware: object = {},
  connection: object = {},
  properties: object = {}
): object => ({
  hardwareProperties: {
    udid: '00008140-000A1B2C3D4E5F60',
    reality: 'physical',
    deviceType: 'iPhone',
    marketingName: 'iPhone 16',
    ...hardware
  },
  connectionProperties: { transportType: 'wired', pairingState: 'paired', ...connection },
  deviceProperties: {
    name: 'My iPhone',
    osVersionNumber: '27.2.1',
    developerModeStatus: 'enabled',
    ...properties
  }
})
const phone = {
  udid: '00008140-000A1B2C3D4E5F60',
  name: 'My iPhone',
  model: 'iPhone 16',
  version: '27.2.1'
}

describe('parsePhones', () => {
  it('lists the iPhones on a cable, and what is to do on them', () => {
    const devices = [
      device(),
      device({}, { pairingState: 'unpaired' }),
      device({}, {}, { developerModeStatus: 'disabled' })
    ]
    expect(parsePhones({ devices })).toEqual([
      phone,
      { ...phone, problem: 'notPaired' },
      { ...phone, problem: 'developerModeOff' }
    ])
  })

  it('leaves out everything else', () => {
    const devices = [
      device({ deviceType: 'iPad' }),
      device({ reality: 'virtual' }),
      device({}, { transportType: 'localNetwork' }),
      device({ udid: '--help' }),
      null
    ]
    expect(parsePhones({ devices })).toEqual([])
    expect(parsePhones(undefined)).toEqual([])
  })
})

it('knows no team without a certificate that has a key', () => {
  expect(parseTeams('     0 valid identities found', '')).toEqual([])
  const broken = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----'
  expect(parseTeams(`  1) ${'A'.repeat(40)} "Apple Development: x"`, broken)).toEqual([])
})

it('tells why an iPhone cannot be controlled', () => {
  expect(causeOf('Timed out while enabling automation mode.')).toBe('uiAutomationOff')
  expect(causeOf('xcodebuild failed with code 65')).toBe('signingFailed')
  expect(causeOf('Unlock My iPhone to Continue')).toBe('locked')
  expect(causeOf('socket hang up')).toBe('failed')
})
