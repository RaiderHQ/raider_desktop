// The element tree of the phone's screen, in one shape for iOS and Android.

import type { MobileOs } from '@shared/types/mobile'
import { elementAt, type Rect, type ScreenElement } from '../../../../shared/types/mobileScreen'
import { parseXml, XmlError, type XmlNode } from './xml'

export interface TreeNode extends ScreenElement {
  tag: string
  parent: TreeNode | null
  children: TreeNode[]
  attributes: Record<string, string>
  /** What an accessibility id finds it by */
  accessibilityId: string
  /** Android's own id; '' on iOS */
  resourceId: string
  /** The words it shows, or a field's content */
  text: string
  /** The words it is known by: a field's label rather than its content */
  label: string
  field: boolean
  secret: boolean
  scrollable: boolean
  webView: boolean
  /** A key of the keyboard on the screen, which iOS has in its tree */
  key: boolean
  /** Any part of that keyboard, also the bar with suggestions. An app's own bar on it is none. */
  keyboard: boolean
}

export interface ScreenTree {
  os: MobileOs
  width: number
  height: number
  /** In the tree's order */
  nodes: TreeNode[]
}

const IOS_FIELDS = ['TextField', 'SecureTextField', 'TextView', 'SearchField']
const IOS_SCROLLABLE = ['ScrollView', 'Table', 'CollectionView']
// The app itself and its window lie behind everything: a tap on them is a tap beside the rest
const IOS_BEHIND = ['Application', 'Window']
// These lie on top of the content's edge and nobody means them
const IOS_SCROLL_BAR = /^(?:Vertical|Horizontal) scroll bar/

const IOS_KEYBOARD = 'XCUIElementTypeKeyboard'
const IOS_SUGGESTIONS = 'SystemInputAssistantView'

/** The bar above an iPhone's keyboard, which can repeat what is typed */
export const isSuggestions = ({ accessibilityId }: TreeNode): boolean =>
  accessibilityId === IOS_SUGGESTIONS

const isTrue = (value: string | undefined): boolean => value === 'true'

type Shape = Omit<
  TreeNode,
  'parent' | 'children' | 'tag' | 'attributes' | 'hasText' | 'rect' | 'keyboard'
>

function iosShape(tag: string, a: Record<string, string>): Shape {
  const type = tag.replace(/^XCUIElementType/, '')
  const { name = '', label = '', value = '' } = a
  const field = IOS_FIELDS.includes(type)
  const secret = type === 'SecureTextField'
  return {
    accessibilityId: name,
    resourceId: '',
    // A password's dots are no words
    text: secret ? '' : field ? value : label || value,
    // As on Android, so that a step says which field it means when a form uses one for all
    label: label || (field ? (a.placeholderValue ?? '') : value),
    field,
    secret,
    scrollable: IOS_SCROLLABLE.includes(type),
    webView: type === 'WebView',
    key: type === 'Key' || (a.traits ?? '').includes('KeyboardKey'),
    tappable: isTrue(a.accessible),
    visible: isTrue(a.visible) && !IOS_SCROLL_BAR.test(label) && !IOS_BEHIND.includes(type)
  }
}

function androidShape(_tag: string, a: Record<string, string>): Shape {
  const { text = '', class: type = '' } = a
  const description = a['content-desc'] ?? ''
  const field = type.endsWith('EditText') || type.endsWith('AutoCompleteTextView')
  const secret = isTrue(a.password)
  return {
    accessibilityId: description,
    resourceId: a['resource-id'] ?? '',
    text: secret ? '' : text,
    label: description || (field ? (a.hint ?? '') : text),
    field,
    secret,
    scrollable: isTrue(a.scrollable),
    webView: type === 'android.webkit.WebView',
    key: false,
    tappable: isTrue(a.clickable),
    visible: a.displayed !== 'false'
  }
}

const EMPTY: Rect = { x: 0, y: 0, width: 0, height: 0 }

function iosRect(a: Record<string, string>): Rect {
  const [x, y, width, height] = [a.x, a.y, a.width, a.height].map(Number)
  return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : EMPTY
}

function androidRect({ bounds = '' }: Record<string, string>): Rect {
  const found = bounds.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/)
  if (!found) return EMPTY
  const [left, top, right, bottom] = found.slice(1).map(Number)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** Throws XmlError when the text isn't a screen's tree */
export function readTree(xml: string, os: MobileOs): ScreenTree {
  const root = parseXml(xml)
  const shape = os === 'ios' ? iosShape : androidShape
  const rectOf = os === 'ios' ? iosRect : androidRect
  const nodes: TreeNode[] = []
  const add = (source: XmlNode, parent: TreeNode | null): void => {
    const own = shape(source.tag, source.attributes)
    const rect = rectOf(source.attributes)
    const node: TreeNode = {
      ...own,
      tag: source.tag,
      parent,
      children: [],
      attributes: source.attributes,
      rect,
      visible: own.visible && rect.width > 0 && rect.height > 0,
      hasText: own.text !== '' || own.field,
      keyboard:
        own.key ||
        (os === 'ios' &&
          (parent?.keyboard ||
            source.tag === IOS_KEYBOARD ||
            own.accessibilityId === IOS_SUGGESTIONS))
    }
    parent?.children.push(node)
    nodes.push(node)
    source.children.forEach((child) => add(child, node))
  }
  // Around the app itself there is one more element, which is no part of the screen
  root.children.forEach((child) => add(child, null))
  const size =
    os === 'ios'
      ? nodes[0]?.rect
      : { width: Number(root.attributes.width), height: Number(root.attributes.height) }
  if (!size || !(size.width > 0) || !(size.height > 0)) throw new XmlError('no screen')
  return { os, width: size.width, height: size.height, nodes }
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1

export const sameRect = (a: Rect, b: Rect): boolean =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height)

export function* ancestors(node: TreeNode): Generator<TreeNode> {
  for (let at = node.parent; at; at = at.parent) yield at
}

export const isInWebView = (node: TreeNode): boolean =>
  node.webView || [...ancestors(node)].some(({ webView }) => webView)

/** An iPhone's tree has most texts of an app twice: one in the other, in the same spot */
const isCopyOf = (node: TreeNode, outer: TreeNode): boolean =>
  node.tag === 'XCUIElementTypeStaticText' &&
  outer.tag === node.tag &&
  node.text !== '' &&
  node.text === outer.text &&
  node.label === outer.label &&
  sameRect(node.rect, outer.rect) &&
  // One that the app gave an id of its own is another element
  (node.accessibilityId === node.label || node.accessibilityId === outer.accessibilityId)

/** The outer one of a text that is there twice, which is the one that has the app's id */
export function withoutCopy(node: TreeNode): TreeNode {
  let at = node
  while (at.parent && isCopyOf(at, at.parent)) at = at.parent
  return at
}

/**
 * The parts of the phone's keyboard, also what holds the keys below it. An app can say of its own
 * keys, as those for a PIN, that they are a keyboard's: without the phone's own there are none.
 */
export function keyboardParts({ nodes }: ScreenTree): TreeNode[] {
  const isOpen = nodes.some((node) => node.tag === IOS_KEYBOARD || isSuggestions(node))
  if (!isOpen) return []
  return nodes.filter(
    ({ keyboard, children }) =>
      keyboard || (children.length > 0 && children.every((child) => child.key))
  )
}

/** Android only: whether this is on a message in front of the app, a window smaller than the screen */
export function isOnMessage({ os, width, height }: ScreenTree, node: TreeNode): boolean {
  const { rect } = [node, ...ancestors(node)].at(-1) as TreeNode
  return os === 'android' && rect.width < width && rect.height < height
}

/** Whether the phone's keyboard is at this point */
export const isOnKeyboard = ({ nodes }: ScreenTree, x: number, y: number): boolean =>
  elementAt(
    nodes.filter(({ keyboard }) => keyboard),
    x,
    y,
    'tap'
  ) !== null

/** On an iPhone words and pictures count as tappable, but leave a tap to what they are in */
const isOnlyShown = ({ tag, attributes }: TreeNode): boolean =>
  /^XCUIElementType(?:StaticText|Image)$/.test(tag) && !/Button|Link/.test(attributes.traits ?? '')

/**
 * Whether a tap on this element would press another one: Appium taps its middle, and in a part of
 * the screen that only holds others there is often a button. The click was meant for neither.
 */
export function tapsAnother({ os, nodes }: ScreenTree, node: TreeNode): boolean {
  // Typed into, not tapped
  if (node.field) return false
  const { x, y, width, height } = node.rect
  const middle = elementAt(nodes, x + width / 2, y + height / 2, 'tap')
  if (!middle || middle === node || withoutCopy(middle) === node || !middle.tappable) return false
  // It would type a letter
  if (middle.key) return true
  const isInside = [...ancestors(middle)].includes(node)
  // An iPhone has one tappable element for a card, and any others in it are its words
  if (node.tappable) return os === 'android' && isInside
  return !(isInside && isOnlyShown(middle))
}

/** Whether what a tap on this element would press is the button that it is in */
export function tapsAround(tree: ScreenTree, node: TreeNode): boolean {
  const button = [...ancestors(node)].find(({ tappable }) => tappable)
  if (node.tappable || !button || !tapsAnother(tree, node)) return false
  const { x, y, width, height } = node.rect
  return elementAt(tree.nodes, x + width / 2, y + height / 2, 'tap') === button
}

/**
 * What can be tapped at this point instead of the card there, whose middle is another button: the
 * smallest element in the card, when a tap in its own middle reaches the card and nothing else.
 */
export function partOfCard(
  { nodes }: ScreenTree,
  card: TreeNode,
  x: number,
  y: number
): TreeNode | null {
  const inCard = nodes.filter((node) => [...ancestors(node)].includes(card))
  const part = elementAt(
    inCard.map((node) => ({ ...node, tappable: false, node })),
    x,
    y,
    'tap'
  )?.node
  if (!part) return null
  const { rect } = part
  const middle = elementAt(nodes, rect.x + rect.width / 2, rect.y + rect.height / 2, 'tap')
  return middle === card ? part : null
}

/**
 * What is on or off where this element is: itself, or the button or card that its words are in.
 * Android says of words that they are on, also inside a button that is off. Null for words that
 * are in neither, which are never off.
 */
export function controlOf({ width, height }: ScreenTree, node: TreeNode): TreeNode | null {
  // Android can't tap a button that is off
  const control = [node, ...ancestors(node)].find(
    ({ tappable, field, attributes }) => tappable || field || attributes.enabled === 'false'
  )
  if (!control) return null
  // What takes taps anywhere, to close the keyboard for example, is no button
  const isMostOfScreen = control.rect.width * control.rect.height > (width * height) / 2
  return isMostOfScreen && control !== node ? null : control
}
