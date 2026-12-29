import { randomUUID } from 'crypto'
import { Menu, type MenuItemConstructorOptions } from 'electron'
import { appState } from '../../appState'
import { englishText } from '../../../../shared/describeStepEnglish'
import type { AssertionMessage } from '../../../../shared/types/pendingAssertion'
import type { AssertKind, ElementTarget } from '../../../../shared/types/step'

const t = (key: string): string => englishText(`assertions.menu.${key}`)

export interface CheckedElement {
  target: ElementTarget
  /** What the test will read as its text now */
  text: string
  field: boolean
  secret: boolean
}

/** The checks for an element of the phone's screen: the website's menu without the page's own */
export function showCheckMenu(
  { target: element, text, field, secret }: CheckedElement,
  post: (message: AssertionMessage) => void
): void {
  const window = appState.mainWindow
  if (!window) return
  const item = (label: string, click: () => void): MenuItemConstructorOptions => ({
    label: t(label),
    click
  })
  const wait = (
    label: string,
    until: 'visible' | 'hidden' | 'enabled'
  ): MenuItemConstructorOptions =>
    item(label, () => post({ id: randomUUID(), kind: 'wait', element, until }))
  const check = (label: string, kind: AssertKind): MenuItemConstructorOptions =>
    item(label, () => post({ id: randomUUID(), kind: 'assert', check: kind, element }))
  const ask = (label: string, kind: AssertKind): MenuItemConstructorOptions =>
    item(label, () => post({ pendingAssertion: kind, element, text }))

  const content = field
    ? [ask('valueIs', 'valueEquals')]
    : [ask('textIs', 'textEquals'), ask('textContains', 'textIncludes')]
  Menu.buildFromTemplate([
    { label: t('header'), enabled: false },
    { type: 'separator' },
    {
      label: t('wait'),
      submenu: [
        wait('waitAppears', 'visible'),
        wait('waitDisappears', 'hidden'),
        wait('waitEnabled', 'enabled')
      ]
    },
    { type: 'separator' },
    check('visible', 'displayed'),
    check('hidden', 'notDisplayed'),
    check('enabled', 'enabled'),
    // A password is never read, so it can't be checked either
    ...(secret ? [] : [{ type: 'separator' } as const, ...content])
  ]).popup({ window })
}
