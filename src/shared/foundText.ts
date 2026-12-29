// What Raider read out of an app, a page or a run's results can be a password. Such text has the
// type FoundText, which nothing can show, put into a form or save. Only the checks in
// fieldSecrecy.ts and failureReason.ts may read it; what they let through is a ShownText.

declare const found: unique symbol
declare const shown: unique symbol

export interface FoundText {
  readonly [found]: true
  readonly length: number
}

export type ShownText = string & { readonly [shown]: true }

export const foundText = (text: string): FoundText => text as unknown as FoundText

/** For the checks only: test/foundText.test.ts lists the files that may use it */
export const readFound = (text: FoundText): string => text as unknown as string

/** For the checks only, as above: this text is no password */
export const mayBeShown = (text: string): ShownText => text as ShownText
