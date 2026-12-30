// Decides which texts of a screen may leave the main process for Inspect: all of them go through
// here, whether they are shown, searched, copied or used to find an element.

import type { MobileOs } from '@shared/types/mobile'
import {
  notTyped,
  saysExpected,
  type KnownSecrets,
  type OnScreen
} from '../../../../shared/fieldSecrecy'
import { foundText, type FoundText, type ShownText } from '../../../../shared/foundText'
import { mobileQuery } from '../../../../shared/mobileLocators'
import { isPasswordCaption } from '../../../../shared/passwordCode'
import type { Rect } from '../../../../shared/types/mobileScreen'
import {
  allFieldSigns,
  candidatesFor,
  findsWanted,
  isNamedForPassword,
  namesOf,
  placeholderOf,
  signsOfWay,
  type MayUse
} from './locate'
import { ancestors, isSuggestions, sameRect, type ScreenTree, type TreeNode } from './tree'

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
// What says nothing of the words in an element. A PIN can be the same number as a position: hiding
// that would tell the PIN
const NOT_TYPED =
  /^(?:type|class|package|resource-id|index|x|y|width|height|bounds|contentSize|rotation|traits|enabled|visible|accessible|displayed|clickable|long-clickable|context-clickable|checkable|checked|focusable|focused|scrollable|selected|password|input-type|max-text-length|multiline|drawing-order|window-id|display-id)$/
const DOTS = /^[•●∙·*]+$/

/** A password field that was seen while it hid what is in it */
export interface SeenField {
  placeholder: string
  /** The app's own id for it, or '' */
  id: string
  /** Its ids and label: a field with others is the next one of a form, in the same place */
  names: string
  rect: Rect
}

/** A field without an id can have its placeholder as one, until something is typed into it */
const givenNames = (node: TreeNode): string =>
  JSON.stringify(Object.entries(namesOf(node)).filter(([, name]) => name !== placeholderOf(node)))

/** What else is known of a recording than its passwords */
interface Seen {
  fields?: SeenField[]
  /** The last field that was used is one for a password */
  typesSecret?: boolean
}

/** Android's content description is no id: it is a label, which can change as the password is shown */
function givenId(os: MobileOs, node: TreeNode): string {
  const { accessibilityId = '', resourceId = '' } = namesOf(node)
  const id = os === 'android' ? resourceId : accessibilityId
  return id === placeholderOf(node) ? '' : id
}

/** The password fields to know by their placeholder and place, when nothing else names them */
export const seenFields = ({ os, nodes }: ScreenTree): SeenField[] =>
  nodes.flatMap((node) => {
    const placeholder = node.secret && placeholderOf(node)
    return placeholder
      ? [{ placeholder, id: givenId(os, node), names: givenNames(node), rect: node.rect }]
      : []
  })

/** What can be read in a password field, or its dots; null when that is only its placeholder */
function heldBy(node: TreeNode): { text: FoundText; isDots: boolean } | null {
  const { attributes, label, secret } = node
  const text = (attributes.value ?? attributes.text ?? '').trim()
  // One that hides what is typed can say its placeholder without calling it one
  const isPlaceholder =
    text === placeholderOf(node)?.trim() ||
    (secret && text === label.trim()) ||
    isPasswordCaption(text)
  return text === '' || isPlaceholder ? null : { text: foundText(text), isDots: DOTS.test(text) }
}

/** What a field shows of itself, when that is neither its placeholder nor dots */
export function contentShown(node: TreeNode): FoundText | undefined {
  const held = heldBy(node)
  return held && !held.isDots ? held.text : undefined
}

export function secrecyOf(
  tree: ScreenTree,
  known: KnownSecrets,
  { fields: seen = [], typesSecret = false }: Seen = {}
): Secrecy {
  const signs = allFieldSigns(tree)
  // As the recorder decides it. That knows which way finds the field; here it could be any
  const isPasswordField = (node: TreeNode): boolean =>
    node.secret ||
    isNamedForPassword(node) ||
    known.isSecret(node.text) ||
    known.isField([signs.get(node) ?? {}]) ||
    seen.some(
      ({ placeholder, id, names, rect }) =>
        placeholder === placeholderOf(node) &&
        sameRect(rect, node.rect) &&
        ((id !== '' && id === givenId(tree.os, node)) || names === givenNames(node))
    ) ||
    (known.hasFields &&
      candidatesFor(tree, node)
        .filter((candidate) => mobileQuery(candidate.target) && findsWanted(candidate))
        .some(({ target }) => known.isField(signsOfWay(node, target))))

  const fields = new Set(
    tree.nodes.filter((node) => (node.field || node.secret) && isPasswordField(node))
  )
  // The field that an element is in
  const inside = new Map<TreeNode, TreeNode>()
  const suggestions = new Set<TreeNode>()
  for (const node of tree.nodes) {
    // The tree's order: what an element is in comes before it
    const { parent } = node
    const field = parent && (fields.has(parent) ? parent : inside.get(parent))
    if (field) inside.set(node, field)
    // It can repeat a password that was typed on the phone itself, which nothing else tells
    const mayRepeat = typesSecret || fields.size > 0
    if (mayRepeat && (isSuggestions(node) || (parent && suggestions.has(parent)))) {
      suggestions.add(node)
    }
  }
  const around = new Map<TreeNode, FoundText[]>()
  const inFields: FoundText[] = []
  for (const field of fields) {
    const held = heldBy(field)
    if (!held) continue
    // Dots are no password, but tell how long it is
    if (!held.isDots) inFields.push(held.text)
    // An iPhone can put the words of what is in an element together for its label
    for (const node of [field, ...ancestors(field)]) {
      around.set(node, [...(around.get(node) ?? []), held.text])
    }
  }
  const onScreen = (node: TreeNode): OnScreen => ({ inFields, around: around.get(node) })
  /** A field can have its caption in it, and the button that shows the password */
  const isPartOfApp = (node: TreeNode, text: string): boolean =>
    isPasswordCaption(text) ||
    (node.tappable &&
      !node.field &&
      !/(?:StaticText|TextView)$/.test(node.attributes.class ?? node.tag))
  const isHidden = (node: TreeNode, text: string, attribute?: string): boolean =>
    (inside.has(node) && !isPartOfApp(node, text)) ||
    suggestions.has(node) ||
    (fields.has(node) && attribute !== undefined && CONTENT.test(attribute))
  /** An iPhone gives an element without an id its words as one, and not always as its label too */
  const isIdOfApp = (node: TreeNode, id: string): boolean => {
    const { label, value } = node.attributes
    const held = [...inFields, ...(around.get(inside.get(node) ?? node) ?? [])]
    return (
      !suggestions.has(node) &&
      !known.isSecret(id) &&
      ![label, value].some((words) => words?.trim() === id.trim()) &&
      !held.some((text) => saysExpected(text, id.trim(), false))
    )
  }

  const show: Secrecy['show'] = (node, text, attribute, cut = (all): string => all) =>
    attribute !== undefined &&
    (NOT_TYPED.test(attribute) || (attribute === 'name' && isIdOfApp(node, text)))
      ? notTyped(cut(text))
      : known.toShow(foundText(text), isHidden(node, text, attribute), onScreen(node), cut)
  const isSecret = (node: TreeNode): boolean => fields.has(node) || inside.has(node)
  return {
    isSecret,
    show,
    toCheck: (node, found) =>
      known.toCheck(found, isSecret(node) || suggestions.has(node), onScreen(node)),
    mayUse: (node, text, attribute) => show(node, text, attribute) !== null
  }
}
