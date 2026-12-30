// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KnownSecrets } from '../../../../src/shared/fieldSecrecy'
import { canUse } from '../../../../src/shared/types/inspect'
import type { ElementTarget } from '../../../../src/shared/types/step'
import { describeElement } from '../../../../src/main/handlers/mobile/recorder/inspect'
import { locate, prove } from '../../../../src/main/handlers/mobile/recorder/locate'
import { Phone } from '../../../../src/main/handlers/mobile/recorder/phone'
import { secrecyOf } from '../../../../src/main/handlers/mobile/recorder/secrecy'
import {
  ancestors,
  isSuggestions,
  type ScreenTree,
  type TreeNode
} from '../../../../src/main/handlers/mobile/recorder/tree'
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

const open = async (os: 'ios' | 'android', screen: string): Promise<[Phone, ScreenTree]> => {
  fake = await startFakeAppium(os, { first: screen })
  process.defaultApp = true
  vi.stubEnv('RAIDER_TEST_APPIUM_PORT', String(fake.port))
  const phone = await Phone.open(os, { platformName: os })
  return [phone, (await phone.screen()).tree!]
}

const holdsSuggestions = (node: TreeNode): boolean =>
  isSuggestions(node) || node.children.some(holdsSuggestions)

describe('every element of a saved screen', () => {
  // The best option that works, both in the tree and on the phone, is what a click would record
  it.each(SCREENS)(
    'has the option on %s that the recorder takes: %s',
    async (os, screen) => {
      const [phone, tree] = await open(os, screen)
      const secrecy = secrecyOf(tree, new KnownSecrets())
      const order = ['reliable', 'mayChange', 'fragile']
      for (const node of tree.nodes) {
        // Its words can be a password, so Inspect leaves them out
        if ([node, ...ancestors(node)].some(isSuggestions)) continue
        const { element, candidates } = describeElement(tree, node, secrecy)
        const { options, chosen } = element
        const recorded = await locate(tree, node, phone)
        let taken: ElementTarget | null = null
        for (const [i, candidate] of candidates.entries()) {
          if (taken || !canUse(options[i].finds)) continue
          if ((await prove(phone, candidate))?.element) taken = candidate.target
        }
        // Around the bar only what the element is called is without those words
        const label = holdsSuggestions(node) && { label: undefined }
        const without = (target?: ElementTarget | null): object | null =>
          target ? { ...target, ...label } : null
        expect(without(taken)).toEqual(without(recorded?.target))
        // On a screen that didn't change, that is the one chosen from the start
        if (recorded) expect(without(candidates[chosen].target)).toEqual(without(recorded.target))
        const ratings = options.map(({ rating }) => order.indexOf(rating))
        expect(ratings).toEqual([...ratings].sort())
      }
    },
    60_000
  )

  it.each(SCREENS)(
    'is found on %s the way it always was: %s',
    async (os, screen) => {
      const [phone, tree] = await open(os, screen)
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
