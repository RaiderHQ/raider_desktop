// Decides which texts of a screen may leave the main process for Inspect: all of them go through
// here, whether they are shown, searched, copied or used to find an element.

import type { KnownSecrets, OnScreen } from '../../../../shared/fieldSecrecy'
import { foundText, type FoundText, type ShownText } from '../../../../shared/foundText'
import { mobileQuery } from '../../../../shared/mobileLocators'
import {
  allFieldSigns,
  candidatesFor,
  findsWanted,
  placeholderOf,
  signsOfWay,
  type MayUse
} from './locate'
import { ancestors, type ScreenTree, type TreeNode } from './tree'

export interface Secrecy {
  /** A password field, also one that shows its password now, or an element in one */
  isSecret(node: TreeNode): boolean
  /** Null when it could be a password. `attribute` is where the text is from, when it is from one. */
  show(
    node: TreeNode,
    text: string,
    attribute?: string,
    cut?: (text: string) => string
  ): ShownText | null
  /** The same for what was read from the phone, to fill in a check */
  toCheck(node: TreeNode, found: FoundText): ShownText | null
  mayUse: MayUse
}

// What a field holds, and where in it the cursor is, which tells how long that is
const CONTENT = /^(?:value|text)$|selection/i
// What says nothing of the words in an element
const STATE =
  /^(?:type|class|package|index|x|y|width|height|bounds|traits|enabled|visible|accessible|displayed|clickable|long-clickable|checkable|checked|focusable|focused|scrollable|selected|password|input-type|multiline)$/
const DOTS = /^[•●∙·*]+$/

/** What can be read in a password field; null when that is nothing, dots or only its placeholder */
function heldBy(node: TreeNode): FoundText | null {
  const { attributes, label, secret } = node
  const text = (attributes.value ?? attributes.text ?? '').trim()
  // One that hides what is typed can say its placeholder without calling it one
  const isPlaceholder = text === placeholderOf(node)?.trim() || (secret && text === label.trim())
  return text === '' || DOTS.test(text) || isPlaceholder ? null : foundText(text)
}

export function secrecyOf(tree: ScreenTree, known: KnownSecrets): Secrecy {
  const signs = allFieldSigns(tree)
  // As the recorder decides it. That knows which way finds the field; here it could be any
  const isPasswordField = (node: TreeNode): boolean =>
    node.secret ||
    known.isSecret(node.text) ||
    known.isField([signs.get(node) ?? {}]) ||
    (known.hasFields &&
      candidatesFor(tree, node)
        .filter((candidate) => mobileQuery(candidate.target) && findsWanted(candidate))
        .some(({ target }) => known.isField(signsOfWay(node, target))))

  const fields = new Set(
    tree.nodes.filter((node) => (node.field || node.secret) && isPasswordField(node))
  )
  const inside = new Set<TreeNode>()
  const around = new Map<TreeNode, FoundText[]>()
  const inFields: FoundText[] = []
  for (const node of tree.nodes) {
    // The tree's order: what an element is in comes before it
    if (node.parent && (fields.has(node.parent) || inside.has(node.parent))) inside.add(node)
  }
  for (const field of fields) {
    const held = heldBy(field)
    if (!held) continue
    inFields.push(held)
    // An iPhone can put the words of what is in an element together for its label
    for (const node of [field, ...ancestors(field)]) {
      around.set(node, [...(around.get(node) ?? []), held])
    }
  }
  const onScreen = (node: TreeNode): OnScreen => ({ inFields, around: around.get(node) })
  const isHidden = (node: TreeNode, attribute?: string): boolean =>
    inside.has(node)
      ? attribute === undefined || !STATE.test(attribute)
      : fields.has(node) && attribute !== undefined && CONTENT.test(attribute)

  const show: Secrecy['show'] = (node, text, attribute, cut) =>
    known.toShow(foundText(text), isHidden(node, attribute), onScreen(node), cut)
  return {
    isSecret: (node) => fields.has(node) || inside.has(node),
    show,
    toCheck: (node, found) =>
      known.toCheck(found, fields.has(node) || inside.has(node), onScreen(node)),
    mayUse: (node, text) => show(node, text) !== null
  }
}
