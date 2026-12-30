// What Inspect shows of an element of the phone's screen. The window names an element by its
// number on a screen and an option by its number in the list; what they stand for stays in main.

import type { ShownText } from '../foundText'
import type { MobileHint } from './mobileScreen'

/** Null when it could be a password: then it never leaves the main process */
export type Inspected = ShownText | null

/** What an element is, in the words people have for it */
export type InspectKind = 'button' | 'field' | 'text' | 'picture' | 'switch' | 'list' | 'part'

/** What an option goes by */
export type InspectWay =
  /** The id that the app gave it */
  | 'id'
  /** Android's text for screen readers, often the words shown */
  | 'spoken'
  | 'text'
  | 'typedText'
  /** An id that looks made up at each start or build */
  | 'madeUp'
  | 'place'

/** How well an option should survive changes in the app */
export type InspectRating = 'reliable' | 'mayChange' | 'fragile'

export interface InspectFinds {
  count: number
  what:
    | 'only'
    /** Or what fills the same space, or its words: a tap is the same there, a look at it isn't */
    | 'sameBox'
    /** A text and its copy in it, which say the same: an iPhone has most texts twice */
    | 'twice'
    | 'others'
    | 'none'
    /** The phone doesn't take such a question */
    | 'refused'
}

export interface InspectOption {
  way: InspectWay
  rating: InspectRating
  value: ShownText
  /** The type it asks for along with the text */
  type?: string
  /** On the screen as Raider read it. Only the phone can say what it finds there now. */
  finds: InspectFinds
}

export interface InspectedElement {
  revision: number
  /** Its number on the screen */
  element: number
  kind: InspectKind
  name: Inspected
  /** What it shows, or a field's content; '' when that is nothing */
  text: Inspected
  /** Null when nothing there can be on or off */
  enabled: boolean | null
  visible: boolean
  field: boolean
  /** There is an element around it to select */
  hasAround: boolean
  /** A tap on it is one for what is around it, as on the words in an Android button */
  tapsAround: boolean
  /** In a web page, which Raider can't look into: there are no options */
  webView: boolean
  /** Best first */
  options: InspectOption[]
  /** The option to start with, which is the one the recorder would use; -1 when there is none */
  chosen: number
  /** On the next screen: `chosen` is the option that it was looked for with */
  kept?: boolean
}

/** Which element to look at */
export type InspectWhich =
  /** At a point of the picture; `after` the one that is selected there: the next one further in */
  | { x: number; y: number; after?: number }
  | { element: number }
  | { around: number }
  /** The one selected on the last screen, found again with this option */
  | { again: number }

/** `gone`: it isn't on the new screen */
export type InspectAnswer = InspectedElement | { hint: MobileHint | 'gone' }

/** Null: something else was selected or done meanwhile, so it wasn't asked */
export type ProofAnswer = InspectFinds | { hint: MobileHint } | null

/** A row of the element tree; its place in the list is the element's number */
export interface TreeRow {
  depth: number
  type: string
  name: Inspected
  id: Inspected
}

export interface RawAttribute {
  name: string
  value: Inspected
}

/** Whether what it finds says what this element says */
export const saysTheSame = ({ what }: InspectFinds): boolean => what === 'only' || what === 'twice'

export const canUse = (finds: InspectFinds): boolean =>
  saysTheSame(finds) || finds.what === 'sameBox'
