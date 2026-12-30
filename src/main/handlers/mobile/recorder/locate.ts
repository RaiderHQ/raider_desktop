// Finds a way to ask for an element that finds exactly that one: by its ids, its words, or else
// its place on the screen. Each is checked against the tree first and then on the phone itself,
// since the test asks the phone.

import type { MobileOs } from '@shared/types/mobile'
import type { InspectWay } from '../../../../shared/types/inspect'
import type { Rect } from '../../../../shared/types/mobileScreen'
import type { ElementTarget, Locator } from '../../../../shared/types/step'
import { signsOf } from '../../../../shared/fieldSecrecy'
import { mobileQuery, type MobileQuery } from '../../../../shared/mobileLocators'
import { ownNames, type FieldNames } from '../../../../shared/sameField'
import { isPasswordFieldName } from '../../../../shared/passwordCode'
import { shortenName } from '../../../../shared/shortenName'
import { xpathLiteral } from '../../../../shared/locatorSelectors'
import { ancestors, sameRect, type ScreenTree, type TreeNode } from './tree'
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
export const compared = (os: MobileOs, by: Locator['by']): string =>
  by === 'accessibilityId'
    ? os === 'ios'
      ? 'name'
      : 'content-desc'
    : by === 'resourceId'
      ? 'resource-id'
      : os === 'ios'
        ? 'label'
        : 'text'

type Index = Map<string, Map<string, TreeNode[]>>
const COMPARED = ['name', 'label', 'content-desc', 'resource-id', 'text']
const indexes = new WeakMap<TreeNode[], Index>()

/** A tree's elements by what locators compare, made once: a tree never changes */
function indexOf(nodes: TreeNode[]): Index {
  const known = indexes.get(nodes)
  if (known) return known
  const index: Index = new Map(COMPARED.map((attribute) => [attribute, new Map()]))
  for (const node of nodes) {
    for (const [attribute, byValue] of index) {
      const value = node.attributes[attribute]
      if (value === undefined) continue
      const same = byValue.get(value)
      if (same) same.push(node)
      else byValue.set(value, [node])
    }
  }
  indexes.set(nodes, index)
  return index
}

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
  return (indexOf(nodes).get(attribute)?.get(wanted) ?? []).filter(
    (node) => type === undefined || typeOf(node) === type
  )
}

/** Whether what this element says may be used to find or name one. `attribute`: where that is from */
export type MayUse = (node: TreeNode, text: string, attribute?: string) => boolean
const anyText: MayUse = () => true

const typeOf = ({ attributes, tag }: TreeNode): string => attributes.class ?? tag

const isIdLike = (id: string): boolean => id !== '' && id.length <= MAX_WORDS
const usableId = (id: string): boolean => isIdLike(id) && !looksGeneratedNative(id)
const madeUpId = (id: string): boolean => isIdLike(id) && looksGeneratedNative(id)

/** Its own words, which can stand for it; a field's content can't, as it changes */
function wordsOf(os: MobileOs, node: TreeNode): string {
  const words = os === 'ios' ? node.attributes.label : node.field ? '' : node.attributes.text
  return !node.secret && words && words.trim() !== '' && words.length <= MAX_WORDS ? words : ''
}

/** iOS gives an element without an id its words as one: those are asked for as words */
const isOwnId = ({ attributes: a, accessibilityId: id }: TreeNode): boolean =>
  id !== a.label && id !== a.value

/** On Android the app's own id first: what screen readers say there can change, as in "2 items" */
function idLocators(
  os: MobileOs,
  box: TreeNode[],
  mayUse: MayUse,
  isWanted: (id: string) => boolean = usableId
): Locator[] {
  const accessibility = box
    .filter((node) => isWanted(node.accessibilityId) && (os === 'android' || isOwnId(node)))
    .filter((node) => mayUse(node, node.accessibilityId, compared(os, 'accessibilityId')))
    .map((node): Locator => ({ by: 'accessibilityId', value: node.accessibilityId }))
  const resource = box
    .filter((node) => isWanted(node.resourceId) && mayUse(node, node.resourceId, 'resource-id'))
    .map((node): Locator => ({ by: 'resourceId', value: node.resourceId }))
  return [...resource, ...accessibility]
}

function wordLocators(os: MobileOs, box: TreeNode[], mayUse: MayUse): Locator[] {
  const words = box.flatMap((node) => {
    const text = wordsOf(os, node)
    return text && mayUse(node, text) ? [{ text, type: typeOf(node) }] : []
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
export function onlyTextIn(os: MobileOs, node: TreeNode): TreeNode | null {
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

/** Where an element is: what to look in, from the outside in */
interface Place {
  /** The nearest element around it that an id finds; null when that is the whole screen */
  anchor: Extract<Locator, { value: string }> | null
  path: { name: string; index: number }[]
}

// A tag that couldn't stand in an XPath counts among all of them
const nameInPath = (tag: string): string => (TAG.test(tag) ? tag : '*')
const alike = (siblings: TreeNode[], name: string): TreeNode[] =>
  name === '*' ? siblings : siblings.filter(({ tag }) => tag === name)
const outermost = ({ nodes }: ScreenTree): TreeNode[] =>
  nodes.filter(({ parent }) => parent === null)

/** Its place among its parent's elements, from the nearest one that an id finds */
function placeOf(tree: ScreenTree, node: TreeNode, mayUse: MayUse): Place {
  const path: Place['path'] = []
  const add = (at: TreeNode): void => {
    const name = nameInPath(at.tag)
    const siblings = at.parent ? at.parent.children : outermost(tree)
    path.unshift({ name, index: alike(siblings, name).indexOf(at) })
  }
  add(node)
  for (const outer of ancestors(node)) {
    const anchor = idLocators(tree.os, [outer], mayUse).find(
      (id) => findInTree(tree, id).length === 1
    )
    if (anchor && 'value' in anchor) return { anchor, path }
    add(outer)
  }
  return { anchor: null, path }
}

function placeXPath({ os }: ScreenTree, { anchor, path }: Place): string {
  const start = anchor ? `//*[@${compared(os, anchor.by)}=${xpathLiteral(anchor.value)}]` : '/'
  return start + path.map(({ name, index }) => `/${name}[${index + 1}]`).join('')
}

function findByPlace(tree: ScreenTree, { anchor, path }: Place): TreeNode[] {
  const [first, ...rest] = path
  const at = ({ name, index }: Place['path'][number], siblings: TreeNode[]): TreeNode[] =>
    alike(siblings, name).slice(index, index + 1)
  const start = anchor
    ? findInTree(tree, anchor).flatMap(({ children }) => at(first, children))
    : at(first, outermost(tree))
  return rest.reduce((found, step) => found.flatMap(({ children }) => at(step, children)), start)
}

/** What people would call it: its words, or those inside it */
export function nameOf(node: TreeNode, mayUse: MayUse = anyText): string {
  const inside = (outer: TreeNode): string[] =>
    outer.children.flatMap((child) =>
      child.text && !child.field ? (mayUse(child, child.text) ? [child.text] : []) : inside(child)
    )
  const own = mayUse(node, node.label) ? node.label : ''
  const name = own || inside(node).join(' ')
  return shortenName(name.replace(/\s+/g, ' ').trim())
}

export const placeholderOf = ({ attributes }: TreeNode): string | undefined =>
  attributes.placeholderValue || attributes.hint

/** What a field is called, by the app or in it */
export function namesOf(node: TreeNode): FieldNames {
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
 * Whether its own names say that it is for a password. To the phone it is none while it shows one,
 * and Raider may never have seen it hidden.
 */
export function isNamedForPassword(node: TreeNode): boolean {
  const { field, attributes, children, resourceId, label } = node
  if (!field) return false
  // On an iPhone the id and the label can be what is in the field, which is no name
  const content = attributes.value ?? attributes.text
  const isPassword = (names: string[], from: 'id' | 'words'): boolean =>
    names.some((name) => name !== content && isPasswordFieldName(name, from))
  // Some apps have a field's label as a text in it
  const textsIn = (outer: TreeNode[]): string[] =>
    outer.flatMap((child) => (child.field ? [] : [child.text, ...textsIn(child.children)]))
  return (
    isPassword([resourceId, attributes.name ?? ''], 'id') ||
    isPassword([label, ...textsIn(children)], 'words') ||
    isPasswordFieldName(placeholderOf(node) ?? '', 'words')
  )
}

/**
 * What this field can be known by again, though it is another kind of element once it shows its
 * password: its names, as far as no other field on the screen has them. Its place isn't one, as
 * another screen can have another field there.
 */
export const fieldSigns = ({ nodes }: ScreenTree, node: TreeNode): FieldNames =>
  ownNames(namesOf(node), nodes.filter((other) => other.field && other !== node).map(namesOf))

/** The same for every field of the screen at once: one by one takes too long on a large one */
export function allFieldSigns({ nodes }: ScreenTree): Map<TreeNode, FieldNames> {
  const names = new Map(nodes.filter(({ field }) => field).map((node) => [node, namesOf(node)]))
  const counts = new Map<string, number>()
  const keyOf = (entry: [string, string]): string => JSON.stringify(entry)
  for (const own of names.values()) {
    for (const entry of Object.entries(own)) {
      counts.set(keyOf(entry), (counts.get(keyOf(entry)) ?? 0) + 1)
    }
  }
  return new Map(
    [...names].map(([node, own]) => [
      node,
      Object.fromEntries(Object.entries(own).filter((entry) => counts.get(keyOf(entry)) === 1))
    ])
  )
}

/**
 * What a field can be known by from how its step finds it. Its placeholder goes with that: a form
 * can use one field, with one id, to ask for a password and then for something else.
 */
export function signsOfWay(node: TreeNode, target: ElementTarget): FieldNames[] {
  const placeholder = placeholderOf(node)
  return signsOf(target).map((names) => (placeholder ? { ...names, placeholder } : names))
}

/** The same for the field and how its step finds it */
export const signsOnScreen = (
  tree: ScreenTree,
  node: TreeNode,
  target: ElementTarget
): FieldNames[] => [fieldSigns(tree, node), ...signsOfWay(node, target)]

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

/** One way to ask for an element, and what it finds in the tree */
export interface Candidate {
  way: InspectWay
  target: ElementTarget
  /** What it may find: the first of them is where it has to be */
  wanted: TreeNode[]
  found: TreeNode[]
  place?: Place
}

interface LocateOptions {
  /** Only the element itself: never what fills the same box, or a button's words */
  itself?: boolean
  mayUse?: MayUse
}

export const findsWanted = ({ found, wanted }: Candidate): boolean =>
  found.length > 0 && found.every((match) => wanted.includes(match))

const wayOf = (os: MobileOs, locator: Locator): InspectWay => {
  if (locator.by === 'mobileText') return locator.type === undefined ? 'text' : 'typedText'
  return os === 'android' && locator.by === 'accessibilityId' ? 'spoken' : 'id'
}

/**
 * All ways to ask for this element that the recorder knows, in its order: it takes the first that
 * finds it on the phone too. Its place is always there, as the last one.
 */
export function candidatesFor(
  tree: ScreenTree,
  node: TreeNode,
  { itself = false, mayUse = anyText }: LocateOptions = {}
): Candidate[] {
  const { os } = tree
  const box = itself ? [node] : sameBox(node)
  const place = placeOf(tree, node, mayUse)
  const xpath = placeXPath(tree, place)
  const base = baseTarget(os, node, xpath, mayUse)
  const text = itself ? null : onlyTextIn(os, node)
  const candidate = (locator: Locator, wanted: TreeNode[]): Candidate => ({
    way: wayOf(os, locator),
    target: { ...base, locator },
    wanted,
    found: findInTree(tree, locator)
  })
  return [
    ...[...idLocators(os, box, mayUse), ...wordLocators(os, box, mayUse)].map((locator) =>
      candidate(locator, box)
    ),
    ...(text ? wordLocators(os, [text], mayUse).map((locator) => candidate(locator, [text])) : []),
    {
      way: 'place',
      target: { ...base, locator: { by: 'xpath', value: xpath } },
      wanted: [node],
      found: [node],
      place
    }
  ]
}

/** The ids that the recorder never goes by, as they change with each start or build */
export function madeUpCandidates(
  tree: ScreenTree,
  node: TreeNode,
  mayUse: MayUse = anyText
): Candidate[] {
  const box = sameBox(node)
  const xpath = placeXPath(tree, placeOf(tree, node, mayUse))
  const base = baseTarget(tree.os, node, xpath, mayUse)
  return idLocators(tree.os, box, mayUse, madeUpId).map((locator) => ({
    way: 'madeUp',
    target: { ...base, locator },
    wanted: box,
    found: findInTree(tree, locator)
  }))
}

function baseTarget(os: MobileOs, node: TreeNode, xpath: string, mayUse: MayUse): ElementTarget {
  const name = nameOf(node, mayUse)
  return {
    strategy: 'xpath',
    value: xpath,
    os,
    ...(name && { label: name }),
    ...(!name && !node.field && { region: true })
  }
}

/**
 * The element that this way finds on a later screen: the same kind of element as `node` was, in
 * the place it had to what is found. Null when it finds none, or several.
 */
export function findAgain(
  tree: ScreenTree,
  node: TreeNode,
  { target, place, wanted }: Candidate
): TreeNode | null {
  const found = place
    ? findByPlace(tree, place)
    : target.locator
      ? findInTree(tree, target.locator)
      : []
  const [first] = found
  if (!first) return null
  // The words in a button were found for it
  if (!wanted.includes(node)) {
    const button = [...ancestors(first)].find(({ tappable }) => tappable)
    return found.length === 1 && button && onlyTextIn(tree.os, button) === first ? button : null
  }
  const box = sameBox(first)
  if (!found.every((match) => box.includes(match))) return null
  const isAlike = (other: TreeNode): boolean =>
    other.tag === node.tag &&
    other.accessibilityId === node.accessibilityId &&
    other.resourceId === node.resourceId
  return box.find(isAlike) ?? box.find(({ tag }) => tag === node.tag) ?? first
}

export interface Proof {
  /** How many elements it finds on the phone */
  count: number
  /** Appium's name for the element; null when it finds another one, or too many to look at */
  element: string | null
}

/** Asks the phone what a way finds there now. Null when the phone doesn't take it. */
export async function prove(
  phone: LivePhone,
  { target, wanted }: Candidate
): Promise<Proof | null> {
  const query = mobileQuery(target)
  if (!query) return null
  try {
    const elements = await phone.findAll(query)
    const count = elements.length
    if (count === 0 || count > MAX_MATCHES) return { count, element: null }
    const rects = await Promise.all(elements.map((element) => phone.rect(element)))
    const isThere = rects.every((found) => sameRect(found, wanted[0].rect))
    return { count, element: isThere ? elements[0] : null }
  } catch (error) {
    // The driver may not take this one; without an answer at all, no other will do better
    if (error instanceof WebDriverError && !NO_ANSWER.includes(error.code)) return null
    throw error
  }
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
  options: LocateOptions = {}
): Promise<Located | null> {
  const tried = new Set<string>()
  for (const candidate of candidatesFor(tree, node, options)) {
    const { target, way } = candidate
    const query = mobileQuery(target)
    if (!query || tried.has(query.value) || !findsWanted(candidate)) continue
    if (way !== 'place' && tried.size >= MAX_TRIES) continue
    tried.add(query.value)
    const proof = await prove(phone, candidate)
    if (proof?.element) return { target, element: proof.element }
  }
  return null
}
