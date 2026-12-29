import { KnownSecrets, signsOf } from '../../../shared/fieldSecrecy'
import type { ElementTarget } from '../../../shared/types/step'

let known = new KnownSecrets()

/** What is known of the passwords of the website test that is being recorded */
export const pageSecrets = (): KnownSecrets => known

/** Another recording starts */
export function forgetPageSecrets(): void {
  known = new KnownSecrets()
}

/** Whether a password is typed there, as the page says or as this test has done */
export const isPasswordField = ({
  element,
  inputType,
  secret
}: {
  element?: ElementTarget
  inputType?: string
  secret?: boolean
}): boolean =>
  !!secret || inputType === 'password' || (!!element && known.isField(signsOf(element)))
