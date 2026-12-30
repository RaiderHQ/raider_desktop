// What Inspect shows of an element, and how a test finds it. Reads the screen's tree only: the
// phone is asked by the recorder. Every text that leaves here went through `Secrecy`.

import type { MobileOs } from '@shared/types/mobile'
import { englishText } from '../../../../shared/describeStepEnglish'
import {
  canUse,
  type Inspected,
  type InspectedElement,
  type InspectFinds,
  type InspectKind,
  type InspectOption,
  type InspectRating,
  type InspectWay,
  type RawAttribute,
  type TreeRow
} from '../../../../shared/types/inspect'
import { mobileQuery } from '../../../../shared/mobileLocators'
import { shortenName } from '../../../../shared/shortenName'
import { contains, elementAt } from '../../../../shared/types/mobileScreen'
import {
  candidatesFor,
  compared,
  findsWanted,
  madeUpCandidates,
  nameOf,
  type Candidate,
  type Proof
} from './locate'
import type { Secrecy } from './secrecy'
import {
  ancestors,
  controlOf,
  isInWebView,
  keyboardParts,
  partOfCard,
  sameRect,
  tapsAnother,
  tapsAround,
  withoutCopy,
  type ScreenTree,
  type TreeNode
} from './tree'

// An app can put a hundred elements in one box, each with an id and words
const MAX_OPTIONS = 20

const RATINGS: Record<InspectWay, InspectRating> = {
  id: 'reliable',
  spoken: 'mayChange',
  text: 'mayChange',
  typedText: 'mayChange',
  madeUp: 'fragile',
  place: 'fragile'
}

const shortType = ({ tag, attributes }: TreeNode): string =>
  (attributes.class ?? tag).replace(/^XCUIElementType/, '').replace(/^.*\./, '')

const IOS_KINDS: Record<string, InspectKind> = {
  Button: 'button',
  Link: 'button',
  Key: 'button',
  StaticText: 'text',
  Image: 'picture',
  Icon: 'picture',
  Switch: 'switch',
  Toggle: 'switch',
  CheckBox: 'switch',
  RadioButton: 'switch'
}

function androidKind(type: string, { tappable, attributes }: TreeNode): InspectKind {
  if (/(?:Switch|CheckBox|ToggleButton|RadioButton|SwitchCompat)$/.test(type)) return 'switch'
  if (attributes.checkable === 'true') return 'switch'
  if (type.endsWith('Button')) return 'button'
  if (type.endsWith('ImageView')) return 'picture'
  // What an app makes itself and that reacts to taps is a button to everyone
  if (tappable) return 'button'
  return type.endsWith('TextView') ? 'text' : 'part'
}

export function kindOf(os: MobileOs, node: TreeNode): InspectKind {
  if (node.field) return 'field'
  if (node.scrollable) return 'list'
  const type = shortType(node)
  if (os === 'android') return androidKind(type, node)
  return IOS_KINDS[type] ?? (/Button|Link/.test(node.attributes.traits ?? '') ? 'button' : 'part')
}

/** An element that only holds another one of its size: nobody means it */
const isBare = ({ tappable, field, label, accessibilityId, resourceId }: TreeNode): boolean =>
  !tappable && !field && label === '' && accessibilityId === '' && resourceId === ''

/** The elements without the phone's keyboard and what holds it. An app's own bar on it stays. */
function withoutKeyboard(tree: ScreenTree): TreeNode[] {
  const { nodes } = tree
  const parts = keyboardParts(tree)
  if (parts.length === 0) return nodes
  const left = new Set(parts.flatMap((part) => [part, ...ancestors(part)]))
  return nodes.filter((node) => !left.has(node))
}

/**
 * Whether the phone's keyboard is what is meant at this point: it is in the picture there, or it
 * covers what the picture shows instead, which no test can use then.
 */
export function isBehindKeyboard(
  tree: ScreenTree,
  x: number,
  y: number,
  isInPicture: boolean
): boolean {
  const isOn = keyboardParts(tree).some(({ visible, rect }) => visible && contains(rect, x, y))
  if (!isOn || isInPicture) return isOn
  // An iPhone says of what the keyboard covers that it isn't visible
  const isCovered = ({ rect, attributes }: TreeNode): boolean =>
    attributes.visible === 'false' && rect.width > 0 && rect.height > 0
  const shown = withoutKeyboard(tree).map((node) => ({
    ...node,
    visible: node.visible || isCovered(node),
    node
  }))
  return !elementAt(shown, x, y, 'tap')?.node.visible
}

/** What can be meant at this point: what a tap there would use, then what is further inside */
export function elementsAt(tree: ScreenTree, x: number, y: number): TreeNode[] {
  const nodes = withoutKeyboard(tree)
  const at = elementAt(nodes, x, y, 'tap')
  if (!at) return []
  const isCard = tree.os === 'android' && at.tappable && tapsAnother(tree, at)
  const first = (isCard && partOfCard(tree, at, x, y)) || at
  const inside = nodes.filter(
    (node) =>
      node.visible &&
      contains(node.rect, x, y) &&
      !(isBare(node) && node.parent && sameRect(node.rect, node.parent.rect)) &&
      [...ancestors(node)].includes(first)
  )
  return [...new Set([first, ...inside].map(withoutCopy))]
}

export function elementAround(node: TreeNode): TreeNode | null {
  const isWorthIt = (outer: TreeNode): boolean =>
    outer.visible && !(isBare(outer) && sameRect(outer.rect, node.rect))
  return [...ancestors(node)].find(isWorthIt) ?? null
}

/** What an option finds in the tree */
export function findsInTree(candidate: Candidate, node: TreeNode): InspectFinds {
  const { length: count } = candidate.found
  if (count === 0) return { count, what: 'none' }
  if (!findsWanted(candidate)) return { count, what: 'others' }
  return { count, what: whatIsFound(candidate.found, node) }
}

/** Every one found is in the same box as the element. The first is the one that a test uses. */
function whatIsFound(found: TreeNode[], node: TreeNode): InspectFinds['what'] {
  if (found[0] !== node) return 'sameBox'
  if (found.length === 1) return 'only'
  return found.every((each) => withoutCopy(each) === node) ? 'twice' : 'sameBox'
}

/** What it finds on the phone, which has the last word */
export function findsOnPhone(
  { found, wanted }: Candidate,
  node: TreeNode,
  proof: Proof | null
): InspectFinds {
  if (!proof) return { count: 0, what: 'refused' }
  const { count, element } = proof
  if (count === 0) return { count, what: 'none' }
  if (!element) return { count, what: 'others' }
  // The phone says where it is, and the tree which of those there it can be
  const matches = found.filter((each) => wanted.includes(each))
  return { count, what: count === matches.length ? whatIsFound(matches, node) : 'sameBox' }
}

/** The options for an element, best first: the order the recorder tries them in */
export function optionsFor(tree: ScreenTree, node: TreeNode, secrecy: Secrecy): Candidate[] {
  if (isInWebView(node)) return []
  const { mayUse } = secrecy
  const all = [...candidatesFor(tree, node, { mayUse }), ...madeUpCandidates(tree, node, mayUse)]
  const asked = new Set<string>()
  const different = all.filter(({ target }) => {
    const query = mobileQuery(target)
    const key = query && `${query.using} ${query.value}`
    if (!key || asked.has(key)) return false
    asked.add(key)
    return true
  })
  const place = different.find(({ way }) => way === 'place')
  const others = different.filter((candidate) => candidate !== place)
  if (others.length < MAX_OPTIONS) return different
  // Those that can't be used only explain something, so they go first
  const kept = [...others]
    .sort((a, b) => Number(findsWanted(b)) - Number(findsWanted(a)))
    .slice(0, MAX_OPTIONS - 1)
  return different.filter((candidate) => candidate === place || kept.includes(candidate))
}

function optionOf(
  os: MobileOs,
  node: TreeNode,
  candidate: Candidate,
  secrecy: Secrecy
): InspectOption | null {
  const { way, target } = candidate
  const { locator } = target
  if (!locator || !('value' in locator || locator.by === 'mobileText')) return null
  // What it goes by was let through already, and is asked about again: this is where it is shown
  const text = 'value' in locator ? locator.value : locator.text
  // A place says nothing of the words in the element itself
  const value = secrecy.show(node, text, way === 'place' ? 'index' : compared(os, locator.by))
  if (value === null) return null
  return {
    way,
    rating: RATINGS[way],
    value,
    ...(locator.by === 'mobileText' &&
      locator.type !== undefined && {
        type: locator.type.replace(/^XCUIElementType/, '').replace(/^.*\./, '')
      }),
    finds: findsInTree(candidate, node)
  }
}

export interface Described {
  element: Omit<InspectedElement, 'revision'>
  /** What the options stand for, by their number */
  candidates: Candidate[]
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

function nameFor(node: TreeNode, secrecy: Secrecy): Inspected {
  const cut = (text: string): string => shortenName(oneLine(text))
  if (node.label) return secrecy.show(node, node.label, undefined, cut)
  return secrecy.show(node, nameOf(node, secrecy.mayUse))
}

/** The id that people would look for, as an iPhone gives what has none its words as one */
const idOf = (os: MobileOs, node: TreeNode): string =>
  os === 'android'
    ? node.resourceId
    : node.accessibilityId === node.attributes.label
      ? ''
      : node.accessibilityId

const idKind = (os: MobileOs): 'resourceId' | 'accessibilityId' =>
  os === 'android' ? 'resourceId' : 'accessibilityId'

export function describeElement(tree: ScreenTree, node: TreeNode, secrecy: Secrecy): Described {
  const known = optionsFor(tree, node, secrecy).flatMap((candidate) => {
    const option = optionOf(tree.os, node, candidate, secrecy)
    return option ? [{ option, candidate }] : []
  })
  const control = controlOf(tree, node)
  return {
    element: {
      element: tree.nodes.indexOf(node),
      kind: kindOf(tree.os, node),
      name: nameFor(node, secrecy),
      text: secrecy.show(node, node.field ? contentOf(node) : node.text, 'text'),
      enabled: control && control.attributes.enabled !== 'false',
      visible: node.visible,
      field: node.field,
      hasAround: elementAround(node) !== null,
      tapsAround: tapsAround(tree, node),
      webView: isInWebView(node),
      options: known.map(({ option }) => option),
      chosen: known.findIndex(({ option }) => canUse(option.finds))
    },
    candidates: known.map(({ candidate }) => candidate)
  }
}

/** The dots of a password are left out of `text`, but are something that is hidden */
const contentOf = ({ text, attributes }: TreeNode): string =>
  text || (attributes.value ?? attributes.text ?? '')

const MAX_ID = 120

/** Every element for the tree, in its order */
export function treeRows({ os, nodes }: ScreenTree, secrecy: Secrecy): TreeRow[] {
  const depths = new Map<TreeNode, number>()
  const cutName = (text: string): string => shortenName(oneLine(text))
  const cutId = (id: string): string => (id.length > MAX_ID ? `${id.slice(0, MAX_ID - 1)}…` : id)
  return nodes.map((node) => {
    const depth = node.parent ? (depths.get(node.parent) ?? 0) + 1 : 0
    depths.set(node, depth)
    return {
      depth,
      type: shortType(node),
      name: secrecy.show(node, node.label, undefined, cutName),
      id: secrecy.show(node, idOf(os, node), compared(os, idKind(os)), cutId)
    }
  })
}

/** What the phone reports for an element, unchanged */
export function rawAttributes(node: TreeNode, secrecy: Secrecy): RawAttribute[] {
  const { tag, attributes } = node
  return [
    // iOS has the type in the attributes too, but not in every version
    ...('type' in attributes || 'class' in attributes
      ? []
      : [{ name: 'type', value: secrecy.show(node, tag, 'type') }]),
    ...Object.entries(attributes).map(([name, value]) => ({
      name,
      value: secrecy.show(node, value, name)
    }))
  ]
}

/** What Search looks in, for each element. Text that is hidden isn't in it, nor a sign of it. */
export function searchTexts({ os, nodes }: ScreenTree, secrecy: Secrecy): string[] {
  return nodes.map((node) => {
    const { label, text, accessibilityId, resourceId, tag, attributes } = node
    const words = [
      secrecy.show(node, label),
      secrecy.show(node, text, 'text'),
      secrecy.show(node, accessibilityId, compared(os, 'accessibilityId')),
      secrecy.show(node, resourceId, 'resource-id')
    ].flatMap((each) => each || [])
    const kind = englishText(`phoneRecorder.inspect.kind.${kindOf(os, node)}`)
    // Between them, so that nothing is found across two of them
    return [...new Set(words), attributes.class ?? tag, kind].map(oneLine).join('\n').toLowerCase()
  })
}

export function search(texts: string[], wanted: string): number[] {
  const words = oneLine(wanted).toLowerCase()
  if (words === '') return []
  return texts.flatMap((text, i) => (text.includes(words) ? [i] : []))
}
