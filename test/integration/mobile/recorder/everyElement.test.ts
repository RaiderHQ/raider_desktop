// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { locate } from '../../../../src/main/handlers/mobile/recorder/locate'
import { Phone } from '../../../../src/main/handlers/mobile/recorder/phone'
import type { TreeNode } from '../../../../src/main/handlers/mobile/recorder/tree'
import { startFakeAppium, type FakeAppium } from '../../../helpers/fakeAppium'

// What the recorder goes by for each element of each saved screen. Inspect lists the same ways, so
// a change here is a change to what recorded tests look for.
const SCREENS = [
  ['ios', 'ios-login'],
  ['ios', 'ios-login-typed'],
  ['ios', 'ios-catalog'],
  ['ios', 'ios-detail'],
  ['android', 'and-login'],
  ['android', 'and-catalog'],
  ['android', 'and-catalog-landscape'],
  ['android', 'and-detail'],
  ['android', 'and-detail-landscape'],
  ['android', 'and-alert'],
  ['android', 'and-web']
] as const

let fake: FakeAppium
afterEach(async () => {
  await fake.close()
  vi.unstubAllEnvs()
  Reflect.deleteProperty(process, 'defaultApp')
})

describe('every element of a saved screen', () => {
  it.each(SCREENS)(
    'is found on %s the way it always was: %s',
    async (os, screen) => {
      fake = await startFakeAppium(os, { first: screen })
      process.defaultApp = true
      vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(fake.port))
      const phone = await Phone.open(os, { platformName: os })
      const tree = (await phone.screen()).tree!
      const pick = async (node: TreeNode, itself: boolean): Promise<string> => {
        const locator = (await locate(tree, node, phone, { itself }))?.target.locator
        return locator ? Object.values(locator).join(' ') : 'nothing'
      }
      const picked: string[] = []
      for (const [i, node] of tree.nodes.entries()) {
        const [forTap, itself] = [await pick(node, false), await pick(node, true)]
        picked.push(`${i} ${forTap}${itself === forTap ? '' : ` | itself: ${itself}`}`)
      }
      expect(picked.join('\n')).toMatchSnapshot()
    },
    60_000
  )
})
