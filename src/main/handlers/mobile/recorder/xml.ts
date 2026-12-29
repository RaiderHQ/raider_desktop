// Reads the element tree that Appium sends. It comes from the app under test, so it can hold
// anything: the reader goes through the text once, has limits, and knows no entities but XML's
// own five and character numbers.

export interface XmlNode {
  tag: string
  attributes: Record<string, string>
  children: XmlNode[]
}

const MAX_LENGTH = 20 * 1024 * 1024
const MAX_NODES = 20_000
const MAX_DEPTH = 400
const MAX_ATTRIBUTES = 100

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g, (whole, name: string) => {
    if (!name.startsWith('#')) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

const isSpace = (char: string): boolean =>
  char === ' ' || char === '\n' || char === '\t' || char === '\r'

/** The root element. Text between elements is left out; the trees have none. */
export function parseXml(xml: string): XmlNode {
  if (xml.length > MAX_LENGTH) throw new XmlError('too long')
  let at = 0
  let count = 0
  let root: XmlNode | null = null
  const open: XmlNode[] = []

  const skipTo = (end: string): void => {
    const found = xml.indexOf(end, at)
    if (found === -1) throw new XmlError(`no ${end}`)
    at = found + end.length
  }
  const skipSpace = (): void => {
    while (at < xml.length && isSpace(xml[at])) at++
  }
  const readName = (): string => {
    const start = at
    while (at < xml.length && !isSpace(xml[at]) && !'=/><"\''.includes(xml[at])) at++
    if (at === start) throw new XmlError('no name')
    return xml.slice(start, at)
  }

  for (;;) {
    const start = xml.indexOf('<', at)
    if (start === -1) break
    at = start + 1
    if (xml.startsWith('?', at)) {
      skipTo('?>')
    } else if (xml.startsWith('!--', at)) {
      skipTo('-->')
    } else if (xml[at] === '!') {
      // A document type can define entities
      throw new XmlError('declaration')
    } else if (xml[at] === '/') {
      at++
      const tag = readName()
      if (open.pop()?.tag !== tag) throw new XmlError('not closed')
      skipTo('>')
    } else {
      const node: XmlNode = { tag: readName(), attributes: Object.create(null), children: [] }
      if (++count > MAX_NODES) throw new XmlError('too many elements')
      for (let attributes = 0; ; attributes++) {
        skipSpace()
        if (at >= xml.length) throw new XmlError('cut off')
        if (xml[at] === '>' || xml[at] === '/') break
        if (attributes >= MAX_ATTRIBUTES) throw new XmlError('too many attributes')
        const name = readName()
        skipSpace()
        if (xml[at++] !== '=') throw new XmlError('no value')
        skipSpace()
        const quote = xml[at++]
        if (quote !== '"' && quote !== "'") throw new XmlError('no quote')
        const from = at
        skipTo(quote)
        node.attributes[name] = decode(xml.slice(from, at - 1))
      }
      const parent = open.at(-1)
      if (parent) parent.children.push(node)
      else if (root) throw new XmlError('two roots')
      else root = node
      if (xml[at] === '/') {
        at++
        if (xml[at] !== '>') throw new XmlError('not closed')
      } else {
        open.push(node)
        if (open.length > MAX_DEPTH) throw new XmlError('too deep')
      }
      at++
    }
  }
  if (!root || open.length > 0) throw new XmlError('cut off')
  return root
}
