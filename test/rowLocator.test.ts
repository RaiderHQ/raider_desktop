import { describe, it, expect, vi } from 'vitest'
import { DEFAULT_PRIORITIES, getPrioritizedSelector } from '../src/preload/selectorStrategy'
import { looksVolatile } from '../src/preload/rowLocator'
import { withinXPath } from '../src/shared/locatorSelectors'
import { isLocator, type Locator } from '../src/shared/types/step'

function found(xpath: string): Node[] {
  const type = XPathResult.ORDERED_NODE_SNAPSHOT_TYPE
  const snap = document.evaluate(xpath, document, null, type, null)
  return Array.from({ length: snap.snapshotLength }, (_, i) => snap.snapshotItem(i)!)
}

const q = (selector: string): Element => document.querySelector(selector)!

/** The pick in a project that finds rows by text; a row pick's fallback must find el alone. */
function pick(el: Element, priorities = DEFAULT_PRIORITIES): Locator | undefined {
  const result = getPrioritizedSelector(el, priorities, 'data-testid', true)
  if (result.locator?.by === 'within') {
    expect(result.strategy).toBe('xpath')
    expect(found(result.selector)).toEqual([el])
    expect(isLocator(result.locator)).toBe(true)
  }
  return result.locator
}

const row = (text: string, inner: unknown): object => ({
  by: 'within',
  container: { role: 'row', text },
  inner
})
const item = (text: string, inner: unknown): object => ({
  by: 'within',
  container: { role: 'listitem', text },
  inner
})
const remove = { by: 'role', role: 'button', name: 'Remove' }

const table = (...rows: string[]): void => {
  document.body.innerHTML = `<table><thead><tr><th>Name</th><th>Action</th></tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells}</tr>`)
    .join('')}</tbody></table>`
}
const person = (name: string, rest = ''): string =>
  `<td>${name}</td>${rest}<td><button>Remove</button></td>`

describe('a target in a table row', () => {
  it('is found by its name in the row a text identifies', () => {
    table(person('Ada'), person('Grace'))
    expect(pick(q('tbody tr:nth-child(2) button'))).toEqual(row('Grace', remove))
  })

  it('keeps finding it when the rows move', () => {
    table(person('Ada'), person('Grace'))
    const button = q('tbody tr button')
    const { selector } = getPrioritizedSelector(button, DEFAULT_PRIORITIES, 'data-testid', true)
    q('tbody').append(q('tbody tr'))
    expect(found(selector)).toEqual([button])
  })

  it('is recorded as today unless the project finds rows by text', () => {
    table(person('Ada'), person('Grace'))
    const locator = getPrioritizedSelector(q('tbody button'), DEFAULT_PRIORITIES).locator
    expect(locator).toMatchObject({ by: 'css', positional: true })
  })

  it('keeps a pick that is not weak', () => {
    table(person('Ada'), '<td>Grace</td><td><button>Promote</button></td>')
    expect(pick(q('tbody tr:nth-child(2) button'))).toMatchObject({ by: 'role', name: 'Promote' })
  })

  // The runtime matches a part of the text in any case, so "Ada" also finds Adam's row
  it.each(['Adam', 'ADA LOVELACE', 'Canada'])('does not trust Ada beside %s', (other) => {
    table(person('Ada', '<td>ada@x.com</td>'), person(other, '<td>other@x.com</td>'))
    expect(pick(q('tbody button'))).toEqual(row('ada@x.com', remove))
    table(person('Ada'), person(other))
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
  })

  it('records the only control of its role without a name', () => {
    const cells = (name: string): string => `<td><input type="checkbox"></td><td>${name}</td>`
    table(cells('Ada'), cells('Grace'))
    expect(pick(q('tbody input'))).toEqual(row('Ada', { by: 'role', role: 'checkbox' }))
  })

  it('has no nameless form when the row has another of the role', () => {
    const cells = (name: string): string => `<td>${name}</td><td><button></button><button></button>`
    table(cells('Ada'), cells('Grace'))
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
  })

  // A number field is a spinbutton to the runtime, not a textbox
  it('uses the runtime role of a number field', () => {
    const cells = (name: string): string => `<td>${name}</td><td><input type="number"><input></td>`
    table(cells('Tea'), cells('Milk'))
    expect(pick(q('tbody input'))).toEqual(row('Tea', { by: 'role', role: 'spinbutton' }))
    expect(pick(q('tbody input:last-child'))).toEqual(row('Tea', { by: 'role', role: 'textbox' }))
  })

  it('finds a cell by its text', () => {
    table('<td>Ada</td><td>Active</td>', '<td>Grace</td><td>Active</td>')
    expect(pick(q('tbody td:last-child'))).toEqual(row('Ada', { by: 'text', text: 'Active' }))
  })

  it('can be the row itself', () => {
    table(person('Ada'), person('Grace'))
    expect(pick(q('tbody tr:last-child'))).toEqual(row('Grace', null))
  })

  it('works in ARIA rows, and in a header row', () => {
    const aria = (name: string): string =>
      `<div role="row"><span role="rowheader">${name}</span><span role="cell"><button>Edit</button></span></div>`
    document.body.innerHTML = `<div role="table">${aria('Ada')}${aria('Grace')}</div>`
    expect(pick(q('button'))).toEqual(row('Ada', { by: 'role', role: 'button', name: 'Edit' }))
    const sort = '<button>Sort</button>'
    document.body.innerHTML = `<table><tr><th>Name</th><th>${sort}</th></tr></table><table><tr><th>City</th><th>${sort}</th></tr></table>`
    expect(pick(q('button'))).toEqual(row('Name', { by: 'role', role: 'button', name: 'Sort' }))
  })

  it('uses the outer row when a nested table repeats', () => {
    const nested = '<table><tr><td>Size</td><td><button>Edit</button></td></tr></table>'
    table(`<td>Shirt</td><td>${nested}</td>`, `<td>Trousers</td><td>${nested}</td>`)
    expect(pick(q('button'))).toEqual(row('Shirt', { by: 'role', role: 'button', name: 'Edit' }))
  })
})

describe('the text a row is known by', () => {
  const only = (cells: string): void =>
    table(`${cells}<td><button>Remove</button></td>`, person('Zed'))

  it('prefers a row header, then other texts, then numbers and dates', () => {
    only('<td>12</td><td>Paris</td><th scope="row">Ada</th>')
    expect(pick(q('tbody button'))).toEqual(row('Ada', remove))
    only('<td>12 May 2026</td><td>Paris</td>')
    expect(pick(q('tbody button'))).toEqual(row('Paris', remove))
    only('<td>$12.50</td>')
    expect(pick(q('tbody button'))).toEqual(row('$12.50', remove))
  })

  it("is the target's own only when there is nothing else", () => {
    table(
      '<td><a href="/a">Ada</a></td><td>Paris</td>',
      '<td><a href="/b">Ada</a></td><td>Rome</td>'
    )
    const inner = { by: 'role', role: 'link', name: 'Ada' }
    expect(pick(q('tbody a'), ['role', 'xpath'])).toEqual(row('Paris', inner))
  })

  it('is never longer than 80 characters, a typed value or a chosen option', () => {
    only(`<td>${'long '.repeat(20)}</td><td>Paris</td>`)
    expect(pick(q('tbody button'))).toEqual(row('Paris', remove))
    only('<td><input value="typed"></td><td><select><option>Chosen</option></select></td>')
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
    only('<td><div contenteditable="true">Typed</div></td><td>Paris</td>')
    expect(pick(q('tbody button'))).toEqual(row('Paris', remove))
  })

  it('reads blocks, line breaks and odd spaces as the runtime does', () => {
    only('<td><div>Ada</div><div>Love&nbsp;lace\n</div></td>')
    expect(pick(q('tbody button'))).toEqual(row('Ada Love lace', remove))
  })

  it.each([`O'Brien`, `the "best"`, `it's "both"`, 'a]b)c', '#{x} \\'])('may hold %s', (name) => {
    table(`<td></td>${person('')}`, person('Zed'))
    q('tbody td').textContent = name
    expect(pick(q('tbody button'))).toEqual(row(name, remove))
  })

  it('leaves out the part of a cell the target is in', () => {
    table(
      '<td>Ada <button>Follow</button></td><td>Paris</td>',
      '<td>Grace <button>Follow</button></td><td>Paris</td>'
    )
    expect(pick(q('tbody button'))).toMatchObject(row('Ada', { name: 'Follow' }))
  })

  it('uses a cell around the target last when the rest is not one text', () => {
    table(
      '<td>Ada <button>Follow</button> Byron</td><td>Paris</td>',
      '<td>Grace <button>Follow</button> Hopper</td><td>Rome</td>'
    )
    expect(pick(q('tbody button'))).toMatchObject(row('Paris', { name: 'Follow' }))
  })

  it('is not taken from hidden markup', () => {
    only('<td><span style="display:none">Secret</span></td><td>Paris</td>')
    expect(pick(q('tbody button'))).toEqual(row('Paris', remove))
  })

  it('may repeat, in another case, in a hidden row', () => {
    table(person('Ada'), person('Grace'))
    q('tbody').insertAdjacentHTML('beforeend', '<tr style="display:none"><td>ADA</td></tr>')
    expect(pick(q('tbody button'))).toEqual(row('Ada', remove))
    q('tbody tr:last-child').removeAttribute('style')
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
  })

  it('counts rows in open shadow roots', () => {
    table(person('Ada'), person('Grace'))
    const host = document.body.appendChild(document.createElement('div'))
    host.attachShadow({ mode: 'open' }).innerHTML = '<table><tr><td>Ada</td></tr></table>'
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
    expect(pick(q('tbody tr:last-child button'))).toEqual(row('Grace', remove))
  })

  it.each([
    ['12', true],
    ['$1,250.00', true],
    ['2026-12-29T10:00Z', true],
    ['12 May 2026', true],
    ['10:45 am', true],
    ['3 days ago', true],
    ['Yesterday', true],
    ['Ada', false],
    ['INV-1042', false],
    ['3 apples', false]
  ])('%s looks changeable: %s', (text, expected) => {
    expect(looksVolatile(text)).toBe(expected)
  })
})

describe('a target in a list item', () => {
  it('is found by a text of its item', () => {
    document.body.innerHTML =
      '<ul><li>Milk <button>Remove</button></li><li>Bread <button>Remove</button></li></ul>'
    expect(pick(q('li:last-child button'))).toEqual(item('Bread', remove))
  })

  it('can be the item itself', () => {
    document.body.innerHTML = '<ul><li><b>Milk</b></li><li><b>Bread</b></li></ul>'
    expect(pick(q('li'))).toEqual(item('Milk', null))
  })

  // The outer item shows the inner one's text too, so that text never names one item
  it('uses the outer item for a nested list', () => {
    const outer = (name: string): string =>
      `<li><span>${name}</span><ul><li>Milk <button>Remove</button></li></ul></li>`
    document.body.innerHTML = `<ul>${outer('Monday shop')}${outer('Friday shop')}</ul>`
    expect(pick(q('button'))).toEqual(item('Monday shop', remove))
  })

  it('is not used for an li outside a list', () => {
    document.body.innerHTML =
      '<div><li>Milk <button>Remove</button></li><li>Bread <button>Remove</button></li></div>'
    expect(pick(q('button'))).toMatchObject({ by: 'css' })
  })
})

describe('the priority', () => {
  const rows = (): void =>
    table(
      '<td>Ada</td><td><button data-testid="rm" data-cy="x">Remove</button></td>',
      '<td>Grace</td><td><button data-testid="rm" data-cy="x">Remove</button></td>'
    )

  it.each<[string[], unknown]>([
    [['testId', 'role', 'css'], { by: 'testId', attribute: 'data-testid', value: 'rm' }],
    [['data-cy', 'css'], { by: 'testId', attribute: 'data-cy', value: 'x' }],
    [['text', 'role', 'css'], { by: 'text', text: 'Remove' }],
    [['label', 'xpath'], remove]
  ])('%j decides how the target is found in the row', (priorities, inner) => {
    rows()
    expect(pick(q('tbody button'), priorities)).toEqual(row('Ada', inner))
  })

  it('keeps the position when it ranks above every name', () => {
    rows()
    expect(pick(q('tbody button'), ['id', 'css', 'role'])).toMatchObject({ by: 'css' })
    expect(pick(q('tbody button'), ['id'])).toMatchObject({ by: 'css' })
  })
})

describe('names inside the row', () => {
  const two = (a: string, b: string): void =>
    table(`<td>Ada</td><td>${a}${b}</td>`, `<td>Grace</td><td>${a}${b}</td>`)

  it.each([
    ['<button aria-label="Edit"><i></i></button>', 'Edit'],
    ['<button><img alt="Edit"></button>', 'Edit'],
    ['<button title="Edit"></button>', 'Edit'],
    ['<input type="submit" value="Edit">', 'Edit']
  ])('%s is %s', (html, name) => {
    two(html, '<button>Remove</button>')
    const inner = { by: 'role', role: 'button', name }
    expect(pick(q('tbody td:last-child > *'))).toEqual(row('Ada', inner))
  })

  it('are compared whole, not as a part', () => {
    two('<button>Edit</button>', '<button>Edit all</button>')
    expect(pick(q('tbody button'))).toEqual(
      row('Ada', { by: 'role', role: 'button', name: 'Edit' })
    )
  })

  it('are not used when another one cannot be read', () => {
    two('<button>Edit</button>', '<button aria-labelledby="gone">Other</button>')
    expect(pick(q('tbody button'), ['role', 'css'])).toMatchObject({ by: 'css' })
  })
})

it('gives up on a page too big to look through, and still picks', () => {
  table(person('Ada'), person('Grace'))
  const all = document.querySelectorAll.bind(document)
  const huge = { length: 1_000_000 } as unknown as NodeListOf<Element>
  document.querySelectorAll = ((s: string) => (s === '*' ? huge : all(s))) as never
  try {
    expect(pick(q('tbody button'))).toMatchObject({ by: 'css' })
  } finally {
    delete (document as { querySelectorAll?: unknown }).querySelectorAll
  }
})

describe('relative times', () => {
  it.each([
    'about 5 hours ago',
    'in 3 days',
    'updated 5 min ago',
    'over 2 years ago',
    'an hour ago'
  ])('%s changes', (text) => expect(looksVolatile(text)).toBe(true))
  it.each(['Chicago', 'Days in Rome', 'Room 3', 'Checked in', '3 day pass'])('%s stays', (text) =>
    expect(looksVolatile(text)).toBe(false)
  )
})

describe('the fallback of a named field in a row', () => {
  it('finds a field by a label elsewhere, in that row only', () => {
    document.body.innerHTML = `<label for="a">Qty</label><label for="b">Qty</label><table>
      <tr><td>Ada</td><td><input id="a"></td></tr><tr><td>Grace</td><td><input id="b"></td></tr></table>`
    const selector = withinXPath(
      { role: 'row', text: 'Grace' },
      { by: 'role', role: 'textbox', name: 'Qty' }
    )!
    expect(found(selector)).toEqual([q('#b')])
    // Reading every label again for each field takes seconds on a big form
    expect(selector).not.toContain('@id=//label')
  })

  it('reads the labels of a big form once', () => {
    document.body.innerHTML = `<table><tr><td>Ada</td><td><label for="a">Qty</label><input id="a"><input></td></tr>
      <tr><td>Grace</td><td><label for="b">Qty</label><input id="b"></td></tr></table>`
    // Each field's own `labels` looks through the whole document
    const labels = vi.spyOn(HTMLInputElement.prototype, 'labels', 'get')
    expect(pick(q('#a'))).toMatchObject({ by: 'id' })
    expect(pick(q('#a'), ['role', 'css'])).toEqual(
      row('Ada', { by: 'role', role: 'textbox', name: 'Qty' })
    )
    const calls = labels.mock.calls.length
    labels.mockRestore()
    expect(calls).toBeLessThanOrEqual(2)
  })

  it('is given up after a few texts', () => {
    const cells = Array.from({ length: 19 }, (_, i) => `<td>Col${i}q</td>`).join('')
    document.body.innerHTML = `<table><tr>${cells}<td><label>Total<input></label><label style="display:none">Total<input></label><input></td></tr><tr><td><label>Total<input></label></td></tr></table>`
    const evaluate = vi.spyOn(document, 'evaluate')
    pick(q('input'))
    const tried = evaluate.mock.calls.filter(([xpath]) => xpath.includes('Col'))
    evaluate.mockRestore()
    expect(tried.length).toBeGreaterThan(0)
    expect(tried.length).toBeLessThanOrEqual(6)
  })
})
