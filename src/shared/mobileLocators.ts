// How an element of a phone's screen is asked for. The recorder proves a locator with exactly
// the query built here, and the Ruby of a recorded test holds the same one.

import type { MobileOs } from './types/mobile'
import type { ElementTarget } from './types/step'
import { xpathLiteral } from './locatorSelectors'

export interface MobileQuery {
  /** Appium's name for the strategy */
  using: 'accessibility id' | 'id' | '-ios predicate string' | '-android uiautomator' | 'xpath'
  value: string
}

/** The key each strategy has in find_element of a Ruby Raider test */
export const QUERY_KEYS: Record<MobileQuery['using'], string> = {
  'accessibility id': 'accessibility_id',
  id: 'id',
  '-ios predicate string': 'predicate',
  '-android uiautomator': 'uiautomator',
  xpath: 'xpath'
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/

const doubleQuoted = (text: string): string =>
  `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/**
 * UiSelector takes \" but no other escape, and a predicate has rules of its own for control
 * characters. XPath has no escapes at all, so it takes over for text with any of those.
 */
const needsXPath = (os: MobileOs, text: string): boolean =>
  CONTROL.test(text) || (os === 'android' && text.includes('\\'))

const uiSelector = (method: 'text' | 'resourceId' | 'description', text: string): MobileQuery => ({
  using: '-android uiautomator',
  value: `new UiSelector().${method}(${doubleQuoted(text)})`
})

const byAttribute = (attribute: string, text: string, type = '*'): MobileQuery => {
  const words = `@${attribute}=${xpathLiteral(text)}`
  // The driver's tree writes a class inside another without its $, which no XPath name can have
  const value = type.includes('$') ? `//*[@class="${type}" and ${words}]` : `//${type}[${words}]`
  return { using: 'xpath', value }
}

// An element type as the trees have them; anything else would be part of the query
const TYPE = /^[A-Za-z][\w.$]*$/

/** Null when the target has no locator for a phone */
export function mobileQuery(target: ElementTarget): MobileQuery | null {
  const { os, locator } = target
  if (!os) return null
  if (!locator) return { using: 'xpath', value: target.value }
  switch (locator.by) {
    case 'accessibilityId':
      return { using: 'accessibility id', value: locator.value }
    case 'resourceId': {
      const { value } = locator
      // The driver's own `id` puts the app's package in front of a bare one, as React Native's are
      if (value.includes(':id/')) return { using: 'id', value }
      return needsXPath('android', value)
        ? byAttribute('resource-id', value)
        : uiSelector('resourceId', value)
    }
    case 'mobileText': {
      const { text } = locator
      const type = locator.type && TYPE.test(locator.type) ? locator.type : undefined
      const attribute = os === 'ios' ? 'label' : 'text'
      if (needsXPath(os, text)) return byAttribute(attribute, text, type)
      if (os === 'android') {
        const query = uiSelector('text', text)
        return type ? { ...query, value: `${query.value}.className(${doubleQuoted(type)})` } : query
      }
      const words = `label == ${doubleQuoted(text)}`
      return {
        using: '-ios predicate string',
        value: type ? `type == ${doubleQuoted(type)} AND ${words}` : words
      }
    }
    case 'xpath':
      return { using: 'xpath', value: locator.value }
    default:
      return null
  }
}

/**
 * The query Android scrolls to an element with: its scroll command knows accessibility ids and
 * UiSelectors only. Null when the element can't be asked for that way.
 */
export function scrollQuery(target: ElementTarget): MobileQuery | null {
  const query = mobileQuery(target)
  if (query?.using === 'id') return uiSelector('resourceId', query.value)
  return query?.using === 'accessibility id' || query?.using === '-android uiautomator'
    ? query
    : null
}

/**
 * The query that finds the list to scroll on Android: its scroll command only takes one that a
 * UiSelector found. Null when the list can't be asked for that way.
 */
export function containerQuery(target: ElementTarget): MobileQuery | null {
  const query = scrollQuery(target)
  if (query?.using !== 'accessibility id') return query
  return needsXPath('android', query.value) ? null : uiSelector('description', query.value)
}
