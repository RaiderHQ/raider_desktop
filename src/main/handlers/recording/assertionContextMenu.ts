import { Menu } from 'electron'
import { randomUUID } from 'crypto'
import { appState } from '../appState'
import { englishText } from '@shared/describeStepEnglish'
import { toElementTarget } from './recorderEvent'
import { isPasswordField, pageSecrets } from './pageSecrets'
import { foundText, type FoundText, type ShownText } from '@shared/foundText'
import type { AssertKind } from '@shared/types/step'
import type { AssertionMessage } from '@shared/types/pendingAssertion'

/** What the recorder page sends when the user right-clicks an element. */
export interface AssertionMenuRequest {
  selector: string
  strategy: string
  /** Semantic locator from the preload; kept only when it is well-formed */
  locator?: unknown
  /** The pick without rows, when the row pick reads the element's own text */
  plain?: { selector: string; strategy: string; locator?: unknown }
  ariaLabel?: string
  placeholder?: string
  /** The element's full text, for an exact-text check */
  elementText?: FoundText
  /** The short text that names the element; empty for a region */
  labelText?: string
  elementValue?: FoundText
  inputType?: string
  /** Whether it is a password field; undefined when the page didn't say */
  secret?: boolean
  /** The words of the field's label */
  fieldLabel?: string
  /** The page used the element for a password before, and for another field now */
  reused?: boolean
  pageTitle?: string
  pageUrl?: string
}

const t = (key: string): string => englishText(`assertions.menu.${key}`)

/** Pops the assertion menu; each choice sends the main window a step or a pending assertion. */
export function showAssertionContextMenu(
  _event: unknown,
  {
    selector,
    strategy,
    locator,
    plain,
    ariaLabel,
    placeholder,
    elementText,
    labelText,
    elementValue,
    inputType,
    secret,
    fieldLabel,
    reused,
    pageTitle,
    pageUrl
  }: AssertionMenuRequest
): void {
  if (!appState.mainWindow) return

  const hints = { innerText: labelText, ariaLabel, placeholder }
  const element = toElementTarget(strategy, selector, { ...hints, locator }) ?? undefined
  const plainElement =
    plain && toElementTarget(plain.strategy, plain.selector, { ...hints, locator: plain.locator })
  const post = (message: AssertionMessage): void => {
    appState.mainWindow!.webContents.send('add-assertion-step', message)
  }
  // Element waits and state checks are complete steps; the rest ask for expected text
  const wait = (until: 'visible' | 'hidden' | 'enabled'): void => {
    if (element) post({ id: randomUUID(), kind: 'wait', element, until })
  }
  const check = (kind: AssertKind): void => {
    if (element) post({ id: randomUUID(), kind: 'assert', check: kind, element })
  }
  const ask = (kind: AssertKind, text: ShownText, needsElement = true): void => {
    if (needsElement && !element) return
    post({
      pendingAssertion: kind,
      ...(needsElement ? { element } : {}),
      // The expected text is still to come, and the app chooses between the two then
      ...(plainElement && (kind === 'textEquals' || kind === 'textIncludes')
        ? { plainElement }
        : {}),
      ...(kind === 'valueEquals' && secret === false ? { plainField: true as const } : {}),
      text
    })
  }

  const isCheckable = inputType === 'checkbox' || inputType === 'radio'

  // A password is never read, so it can't be checked either
  const known = pageSecrets()
  const isSecret = isPasswordField({ element, inputType, secret, fieldLabel, reused })
  const text = known.toCheck(elementText ?? foundText(''), isSecret)
  const value = known.toCheck(elementValue ?? foundText(''), isSecret)
  const [title, address] = [pageTitle, pageUrl].map((found = '') =>
    known.toCheck(foundText(found), false)
  )
  const leftOut = { label: t('couldBePassword'), enabled: false }
  const content: Electron.MenuItemConstructorOptions[] =
    text === null || value === null
      ? [leftOut, { type: 'separator' }]
      : [
          { label: t('textIs'), click: (): void => ask('textEquals', text) },
          { label: t('textContains'), click: (): void => ask('textIncludes', text) },
          { label: t('valueIs'), click: (): void => ask('valueEquals', value) },
          { type: 'separator' }
        ]

  const pageCheck = (
    label: string,
    kind: AssertKind,
    shown: ShownText | null
  ): Electron.MenuItemConstructorOptions[] =>
    shown === null ? [] : [{ label: t(label), click: (): void => ask(kind, shown, false) }]

  const template: (Electron.MenuItemConstructorOptions | Electron.MenuItem)[] = [
    { label: t('header'), enabled: false },
    { type: 'separator' },

    // --- Wait submenu ---
    {
      label: t('wait'),
      submenu: [
        { label: t('waitAppears'), click: (): void => wait('visible') },
        { label: t('waitDisappears'), click: (): void => wait('hidden') },
        { label: t('waitEnabled'), click: (): void => wait('enabled') }
      ]
    },
    { type: 'separator' },

    // --- Assert element state ---
    { label: t('visible'), click: (): void => check('displayed') },
    { label: t('hidden'), click: (): void => check('notDisplayed') },
    { label: t('enabled'), click: (): void => check('enabled') },
    ...(isCheckable ? [{ label: t('checked'), click: (): void => check('checked') }] : []),
    { type: 'separator' },

    // --- Assert content ---
    ...content,

    // --- Assert page ---
    ...pageCheck('titleIs', 'titleEquals', title),
    ...pageCheck('urlContains', 'urlIncludes', address),
    // Said once
    ...((title === null || address === null) && !content.includes(leftOut) ? [leftOut] : [])
  ]

  const menu = Menu.buildFromTemplate(template)
  if (appState.recorderWindow) {
    menu.popup({ window: appState.recorderWindow })
  } else if (appState.mainWindow) {
    menu.popup({ window: appState.mainWindow })
  }
}
