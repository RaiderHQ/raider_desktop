import { randomUUID } from 'crypto'
import { Menu, type MenuItemConstructorOptions } from 'electron'
import { appState } from '../../appState'
import { englishText } from '../../../../shared/describeStepEnglish'
import type { ShownText } from '../../../../shared/foundText'
import type { AssertionMessage } from '../../../../shared/types/pendingAssertion'
import type { AssertKind, ElementTarget } from '../../../../shared/types/step'

const t = (key: string): string => englishText(`assertions.menu.${key}`)

export interface CheckedElement {
  target: ElementTarget
  /** What is on or off there; null when nothing is, so there is nothing to check */
  control: ElementTarget | null
  /** What the test will read as its text now; null when it could be a password, or another's */
  text: ShownText | null
  field: boolean
  /** The test could find what is around it or in it, whose text is another one */
  notItself?: boolean
}

/** The checks for an element of the phone's screen: the website's menu without the page's own */
export function showCheckMenu(
  { target: element, control, text, field, notItself = false }: CheckedElement,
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
    until: 'visible' | 'hidden' | 'enabled',
    on = element
  ): MenuItemConstructorOptions =>
    item(label, () => post({ id: randomUUID(), kind: 'wait', element: on, until }))
  const check = (label: string, kind: AssertKind, on = element): MenuItemConstructorOptions =>
    item(label, () => post({ id: randomUUID(), kind: 'assert', check: kind, element: on }))
  const content = (found: ShownText): MenuItemConstructorOptions[] => {
    const ask = (label: string, kind: AssertKind): MenuItemConstructorOptions =>
      item(label, () => post({ pendingAssertion: kind, element, text: found }))
    return field
      ? [
          item('valueIs', () =>
            post({ pendingAssertion: 'valueEquals', element, plainField: true, text: found })
          )
        ]
      : [ask('textIs', 'textEquals'), ask('textContains', 'textIncludes')]
  }
  Menu.buildFromTemplate([
    { label: t('header'), enabled: false },
    { type: 'separator' },
    {
      label: t('wait'),
      submenu: [
        wait('waitAppears', 'visible'),
        wait('waitDisappears', 'hidden'),
        ...(control ? [wait('waitEnabled', 'enabled', control)] : [])
      ]
    },
    { type: 'separator' },
    check('visible', 'displayed'),
    check('hidden', 'notDisplayed'),
    ...(control ? [check('enabled', 'enabled', control)] : []),
    { type: 'separator' },
    // A password is never read, so it can't be checked either
    ...(text === null
      ? [{ label: t(notItself ? 'notItself' : 'couldBePassword'), enabled: false }]
      : content(text))
  ]).popup({ window })
}
