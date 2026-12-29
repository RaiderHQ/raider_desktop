// What Raider read out of an app, a page or a run's results can be a password. Such text is a
// FoundText, which nothing can show, put into a form or save: anywhere that would write it out
// gets "(hidden)" instead. Only the checks in fieldSecrecy.ts and failureReason.ts may read it;
// what they let through is a ShownText.
//
// It can't be sent between Electron's processes, where only an empty object would arrive. So text
// is sent as it is and becomes a FoundText where it arrives, before anything else has it.

const HIDDEN = '(hidden)'

declare const shown: unique symbol

// Kept beside the object, out of reach of all that prints objects. A #private field would do the
// same, but Electronegativity, the security scan in CI, then skips the whole main process.
const texts = new WeakMap<FoundText, string>()

export class FoundText {
  constructor(text: string) {
    texts.set(this, text)
  }

  get length(): number {
    return FoundText.read(this).length
  }

  toString(): string {
    return HIDDEN
  }

  toJSON(): string {
    return HIDDEN
  }

  /** What console.log writes in Node, which has its own way to print objects */
  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return HIDDEN
  }

  /** Called by readFound only */
  static read(found: FoundText): string {
    const text = texts.get(found)
    if (text === undefined) throw new TypeError('This text was not wrapped here')
    return text
  }
}

export type ShownText = string & { readonly [shown]: true }

export const foundText = (text: string): FoundText => new FoundText(text)

/** For the checks only: test/foundText.test.ts lists the files that may use it */
export const readFound = (found: FoundText): string => FoundText.read(found)

/** For the checks only, as above: this text is no password */
export const mayBeShown = (text: string): ShownText => text as ShownText
