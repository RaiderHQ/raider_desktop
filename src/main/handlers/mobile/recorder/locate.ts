// Finds a way to ask for an element that finds exactly that one: by its ids, its words, or else
// its place on the screen. Each is checked against the tree first and then on the phone itself,
// since the test asks the phone.

import type { MobileOs } from '@shared/types/mobile'
import type { Rect } from '../../../../shared/types/mobileScreen'
import type { ElementTarget, Locator } from '../../../../shared/types/step'
import { signsOf } from '../../../../shared/fieldSecrecy'
import { mobileQuery, type MobileQuery } from '../../../../shared/mobileLocators'
import { ownNames, type FieldNames } from '../../../../shared/sameField'
import { shortenName } from '../../../../shared/shortenName'
import { xpathLiteral } from '../../../../shared/locatorSelectors'
import { ancestors, type ScreenTree, type TreeNode } from './tree'
import { WebDriverError } from './webdriver'

const MAX_WORDS = 200
const MAX_MATCHES = 6
// An app can put thousands of elements in one box
const MAX_BOX = 100
const MAX_TRIES = 12

/** Ids that change between two starts or builds of the app: memory addresses, UUIDs and the like */
export const looksGeneratedNative = (id: string): boolean =>
  /0x[0-9a-f]{4,}/i.test(id) ||
  /[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id) ||
  /(?:^|[^0-9a-z])(?=[a-f]*[0-9])[0-9a-f]{12,}(?:$|[^0-9a-z])/i.test(id) ||
  /\d{8,}/.test(id) ||
  /^_Tt/.test(id) ||
  /^:r[0-9a-z]*:$/.test(id)

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1

export const sameRect = (a: Rect, b: Rect): boolean =>
  near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height)

/**
 * The element with those right around and inside it that fill the same box, itself first. iOS
 * shows a text with an id as two of them, and a tap or a look at either is the same.
 */
function sameBox(node: TreeNode): TreeNode[] {
  const box = [node]
  for (const parent of ancestors(node)) {
    if (!sameRect(parent.rect, node.rect)) break
    box.push(parent)
  }
  const addInner = (outer: TreeNode): void =>
    outer.children
      .filter((child) => sameRect(child.rect, node.rect))
      .forEach((child) => {
        box.push(child)
        addInner(child)
      })
  addInner(node)
  return box.slice(0, MAX_BOX)
}

/** The attribute a locator compares, as the tree has it */
const compared = (os: MobileOs, by: Locator['by']): string =>
  by === 'accessibilityId'
    ? os === 'ios'
      ? 'name'
      : 'content-desc'
    : by === 'resourceId'
      ? 'resource-id'
      : os === 'ios'
        ? 'label'
        : 'text'

/** The elements in the tree that a locator finds, in the order the phone gives them */
export function findInTree({ os, nodes }: ScreenTree, locator: Locator): TreeNode[] {
  if (
    locator.by !== 'accessibilityId' &&
    locator.by !== 'resourceId' &&
    locator.by !== 'mobileText'
  )
    return []
  const attribute = compared(os, locator.by)
  const wanted = locator.by === 'mobileText' ? locator.text : locator.value
  const type = locator.by === 'mobileText' ? locator.type : undefined
  return nodes.filter(
    (node) =>
      node.attributes[attribute] === wanted &&
      (type === undefined || (node.attributes.class ?? node.tag) === type)
  )
}

const usableId = (id: string): boolean =>
  id !== '' && id.length <= MAX_WORDS && !looksGeneratedNative(id)

/** Its own words, which can stand for it; a field's content can't, as it changes */
function wordsOf(os: MobileOs, node: TreeNode): string {
  const words = os === 'ios' ? node.attributes.label : node.field ? '' : node.attributes.text
  return !node.secret && words && words.trim() !== '' && words.length <= MAX_WORDS ? words : ''
}

/** iOS gives an element without an id its words as one: those are asked for as words */
const isOwnId = ({ attributes: a, accessibilityId: id }: TreeNode): boolean =>
  id !== a.label && id !== a.value

/** On Android the app's own id first: what screen readers say there can change, as in "2 items" */
function idLocators(os: MobileOs, box: TreeNode[]): Locator[] {
  const accessibility = box
    .filter((node) => usableId(node.accessibilityId) && (os === 'android' || isOwnId(node)))
    .map((node): Locator => ({ by: 'accessibilityId', value: node.accessibilityId }))
  const resource = box
    .filter((node) => usableId(node.resourceId))
    .map((node): Locator => ({ by: 'resourceId', value: node.resourceId }))
  return [...resource, ...accessibility]
}

function wordLocators(os: MobileOs, box: TreeNode[]): Locator[] {
  const words = box.flatMap((node) => {
    const text = wordsOf(os, node)
    return text ? [{ text, type: node.attributes.class ?? node.tag }] : []
  })
  return [
    ...words.map(({ text }): Locator => ({ by: 'mobileText', text })),
    ...words.map(({ text, type }): Locator => ({ by: 'mobileText', text, type }))
  ]
}

/**
 * The one text inside an Android view that reacts to taps: a tap on it is a tap on the view.
 * Null when there are more, or when something else would take the tap.
 */
function onlyTextIn(os: MobileOs, node: TreeNode): TreeNode | null {
  if (os !== 'android' || !node.tappable || node.scrollable || node.field) return null
  const found: TreeNode[] = []
  const look = (outer: TreeNode): void => {
    for (const child of outer.children) {
      if (found.length > 1) return
      if (wordsOf(os, child)) found.push(child)
      look(child)
    }
  }
  look(node)
  const [text] = found
  if (found.length !== 1 || !text.visible || text.tappable) return null
  return [...ancestors(text)].find(({ tappable }) => tappable) === node ? text : null
}

const TAG = /^[A-Za-z][\w.]*$/

/** Its place among its parent's elements, from the nearest one that an id finds */
export function placeXPath(tree: ScreenTree, node: TreeNode): string {
  const { os } = tree
  const step = ({ tag, parent }: TreeNode, self: TreeNode): string => {
    const siblings = parent ? parent.children : tree.nodes.filter((n) => n.parent === null)
    // A tag that couldn't stand in an XPath counts among all of them
    const name = TAG.test(tag) ? tag : '*'
    const alike = name === '*' ? siblings : siblings.filter((sibling) => sibling.tag === tag)
    return `/${name}[${alike.indexOf(self) + 1}]`
  }
  let path = step(node, node)
  for (const outer of ancestors(node)) {
    const anchor = idLocators(os, [outer]).find((id) => findInTree(tree, id).length === 1)
    if (anchor && 'value' in anchor) {
      return `//*[@${compared(os, anchor.by)}=${xpathLiteral(anchor.value)}]${path}`
    }
    path = step(outer, outer) + path
  }
  return `/${path}`
}

/** What people would call it: its words, or those inside it */
export function nameOf(node: TreeNode): string {
  const inside = (outer: TreeNode): string[] =>
    outer.children.flatMap((child) => (child.text && !child.field ? [child.text] : inside(child)))
  const name = node.label || inside(node).join(' ')
  return shortenName(name.replace(/\s+/g, ' ').trim())
}

const placeholderOf = ({ attributes }: TreeNode): string | undefined =>
  attributes.placeholderValue || attributes.hint

/** What a field is called, by the app or in it */
function namesOf(node: TreeNode): FieldNames {
  const { accessibilityId, resourceId, label, attributes } = node
  const placeholder = placeholderOf(node)
  const names = {
    // An iPhone can give a field without an id its content as one
    accessibilityId: accessibilityId !== attributes.value && accessibilityId,
    resourceId,
    // Android has no label for one that only has a placeholder
    label: label !== placeholder && label,
    placeholder
  }
  return Object.fromEntries(
    Object.entries(names).filter((entry): entry is [string, string] => !!entry[1])
  )
}

/**
 * What this field can be known by again, though it is another kind of element once it shows its
 * password: its names, as far as no other field on the screen has them. Its place isn't one, as
 * another screen can have another field there.
 */
export const fieldSigns = ({ nodes }: ScreenTree, node: TreeNode): FieldNames =>
  ownNames(namesOf(node), nodes.filter((other) => other.field && other !== node).map(namesOf))

/**
 * The same for the field and how its step finds it. Its placeholder goes with the latter too: a
 * form can use one field, with one id, to ask for a password and then for something else.
 */
export function signsOnScreen(
  tree: ScreenTree,
  node: TreeNode,
  target: ElementTarget
): FieldNames[] {
  const placeholder = placeholderOf(node)
  const found = signsOf(target).map((names) => (placeholder ? { ...names, placeholder } : names))
  return [fieldSigns(tree, node), ...found]
}

const NO_ANSWER = ['invalid session id', 'timeout']

export interface LivePhone {
  /** The ids of the elements a query finds now, in the phone's order */
  findAll(query: MobileQuery): Promise<string[]>
  rect(element: string): Promise<Rect>
}

export interface Located {
  target: ElementTarget
  /** Appium's name for the element, for as long as the screen stays */
  element: string
}

/**
 * A target that finds this element and no other, on the phone too. Null when none does: then
 * the screen isn't the one in the tree any more. For a tap it may find what fills the same box, or
 * a button's words; with `itself` it never does.
 */
export async function locate(
  tree: ScreenTree,
  node: TreeNode,
  phone: LivePhone,
  { itself = false }: { itself?: boolean } = {}
): Promise<Located | null> {
  const { os } = tree
  const box = itself ? [node] : sameBox(node)
  const xpath = placeXPath(tree, node)
  const name = nameOf(node)
  const base: ElementTarget = {
    strategy: 'xpath',
    value: xpath,
    os,
    ...(name && { label: name }),
    ...(!name && !node.field && { region: true })
  }
  const tried = new Set<string>()
  /** Appium's name for the element in `rect`, when the locator finds that and nothing else */
  const prove = async (target: ElementTarget, rect: Rect): Promise<string | null> => {
    const query = mobileQuery(target)
    if (!query || tried.has(query.value)) return null
    tried.add(query.value)
    try {
      const elements = await phone.findAll(query)
      if (elements.length === 0 || elements.length > MAX_MATCHES) return null
      const rects = await Promise.all(elements.map((element) => phone.rect(element)))
      return rects.every((found) => sameRect(found, rect)) ? elements[0] : null
    } catch (error) {
      // The driver may not take this one; without an answer at all, no other will do better
      if (error instanceof WebDriverError && !NO_ANSWER.includes(error.code)) return null
      throw error
    }
  }

  const text = itself ? null : onlyTextIn(os, node)
  const ways = [
    ...[...idLocators(os, box), ...wordLocators(os, box)].map((locator) => ({ locator, box })),
    ...(text ? wordLocators(os, [text]).map((locator) => ({ locator, box: [text] })) : [])
  ]
  for (const { locator, box: wanted } of ways) {
    if (tried.size >= MAX_TRIES) break
    const found = findInTree(tree, locator)
    if (found.length === 0 || !found.every((match) => wanted.includes(match))) continue
    const target: ElementTarget = { ...base, locator }
    const element = await prove(target, wanted[0].rect)
    if (element) return { target, element }
  }
  const target: ElementTarget = { ...base, locator: { by: 'xpath', value: xpath } }
  const element = await prove(target, node.rect)
  return element ? { target, element } : null
}
