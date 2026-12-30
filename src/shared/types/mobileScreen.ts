import type { MobileCheck, MobileEvent, MobileOs, StartRecordingError } from './mobile'
import type { Step } from './step'

/** In the tree's own units: points on iOS, pixels on Android */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** What the recorder needs to know about an element to outline it and to choose it */
export interface ScreenElement {
  rect: Rect
  visible: boolean
  /** Reacts to a tap of its own, so a tap on something inside it is meant for it */
  tappable: boolean
  /** Shows words, or is a field: worth a check */
  hasText: boolean
  /** Part of the phone's keyboard */
  keyboard?: boolean
}

export type MobileDirection = 'up' | 'down' | 'left' | 'right'

/** The phone's screen as the recorder shows it. Actions name its `revision`. */
export interface MobileScreen {
  revision: number
  os: MobileOs
  width: number
  height: number
  /** PNG, as a data URL */
  image: string
  /** In the tree's order: what comes later lies on top */
  elements: ScreenElement[]
}

/** A field that was tapped: typing goes to it */
export interface ChosenField {
  name: string
  /** A password: what is typed is never kept */
  secret: boolean
}

/** What the user does on the picture; points are in the screen's own units */
export type MobileAction =
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'swipe'; fromX: number; fromY: number; toX: number; toY: number }
  /** To the chosen field */
  | { kind: 'type'; text: string }
  | { kind: 'clear' }
  | { kind: 'tapField' }
  | { kind: 'back' }
  | { kind: 'refresh' }
  /** With the element that Inspect shows, found by one of its options */
  | { kind: 'use'; element: number; option: number; purpose: UsePurpose }

export type UsePurpose =
  /** Taps it, or chooses a field to type into */
  | 'tap'
  /** Opens the menu with checks */
  | 'check'
  /** Takes it for the step that gets another element */
  | 'repick'
  /** Answers with the Ruby that finds it */
  | 'copy'

/** Why nothing happened: said to the user, who can go on */
export type MobileHint =
  /** The screen isn't the one the user saw any more */
  | 'changed'
  /** Or only something whose middle, where it would be tapped, is another element */
  | 'nothingHere'
  /** A button is in the middle of a card, where a tap on the card would land */
  | 'buttonInMiddle'
  | 'webView'
  | 'keyboard'
  /** An iPhone leaves its keyboard out of pictures while a password is typed */
  | 'keyboardHidden'
  /** The same for one without a key that closes it, as a number pad */
  | 'keyboardHiddenNoReturn'
  /** Chosen for a step, but it is no part of the app */
  | 'keyboardPick'
  /** The same for one that the picture doesn't show */
  | 'keyboardPickHidden'
  /** Clicked in Inspect: what is behind it can't be used, and it is no part of the app */
  | 'keyboardOver'
  | 'keyboardOverNoReturn'
  | 'keyboardOverHidden'
  | 'keyboardOverHiddenNoReturn'
  | 'noText'
  | 'notScrollable'
  /** Android's keyboard can't be closed, and the swipe would go across it */
  | 'keyboardOpen'
  /** Only the picture could be read, not what is on it, or it is from before a turn */
  | 'unreadable'
  /** Chosen for a check of being enabled, which this element never says of itself */
  | 'notOnOff'
  /** The option can find another element in the same place, and the step compares what it says */
  | 'notOnlyThis'
  /** Can't be used while it isn't on the screen */
  | 'notVisible'
  | 'failed'
  /** Not even a picture of the screen came, and nothing says that the phone was closed */
  | 'noAnswer'
  /** The session is over: the app or the phone was closed */
  | 'ended'

/** What an action recorded, in order. Each is also pushed, which can arrive later than an answer. */
export type PhoneRecorded =
  | { type: 'step'; step: Step }
  | Extract<MobileEvent, { type: 'scrolledTo' }>

/** The new screen comes as a 'mobile-event', which can arrive after this answer */
export interface MobileActionResult {
  /** The newest screen: until it is here, the picture is an old one */
  revision?: number
  hint?: MobileHint
  field?: ChosenField
  /** For `copy` */
  ruby?: string
}

/** What starting a recording answers with */
export interface StartRecordingResult {
  success: boolean
  /** The website's address, and what records it; '' for a phone */
  url: string
  preloadPath: string
  /** The address isn't an http(s) website the recorder can open */
  reason?: 'unsupportedUrl'
  /** Set when a phone is recorded */
  os?: MobileOs
  /** What is missing on this computer to use a phone */
  checks?: MobileCheck[]
  phoneError?: StartRecordingError
}

export const contains = ({ x, y, width, height }: Rect, px: number, py: number): boolean =>
  px >= x && py >= y && px < x + width && py < y + height

const area = ({ rect }: ScreenElement): number => rect.width * rect.height

const smallest = <T extends ScreenElement>(elements: T[]): T | null =>
  // On a tie the first, which is the outer one
  elements.reduce<T | null>((best, e) => (best && area(best) <= area(e) ? best : e), null)

/**
 * The element a click at this point means: for a tap the topmost one that reacts to taps, else
 * the smallest; for a check the smallest that shows words.
 */
export function elementAt<T extends ScreenElement>(
  elements: T[],
  x: number,
  y: number,
  purpose: 'tap' | 'check'
): T | null {
  const here = elements.filter((e) => e.visible && contains(e.rect, x, y))
  if (purpose === 'check') return smallest(here.filter((e) => e.hasText)) ?? null
  return here.filter((e) => e.tappable).at(-1) ?? smallest(here)
}
