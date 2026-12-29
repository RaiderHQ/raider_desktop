import { KnownSecrets, signsOf } from '../../../shared/fieldSecrecy'
import type { FieldNames } from '../../../shared/sameField'
import type { ElementTarget } from '../../../shared/types/step'

let known = new KnownSecrets()

/** What is known of the passwords of the website test that is being recorded */
export const pageSecrets = (): KnownSecrets => known

/** Another recording starts */
export function forgetPageSecrets(): void {
  known = new KnownSecrets()
}

/** What a field of the page can be known by again; `label` is what the page says next to it */
export const signsOnPage = (element: ElementTarget, label: string | undefined): FieldNames[] =>
  signsOf(element).map((names) => (label ? { ...names, labelled: label } : names))

/** Whether a password is typed there, as the page says or as this test has done */
export const isPasswordField = ({
  element,
  inputType,
  secret,
  fieldLabel,
  reused
}: {
  element?: ElementTarget
  inputType?: string
  secret?: boolean
  fieldLabel?: string
  /** The page used the element for a password before, and for another field now */
  reused?: boolean
}): boolean =>
  !!secret ||
  inputType === 'password' ||
  (!!element && !reused && known.isField(signsOnPage(element, fieldLabel)))
