// Ruby that gives Appium another app than the project's settings do. Appium would open it, and with
// a fresh app for every test delete it, although nobody was asked about that one.

// `x['app'] = …`, `x.store('app', …)`
const assigned = (name: string): string =>
  `\\[\\s*[:'"]+(?:appium:)?${name}['"]?\\s*\\]\\s*(?:\\|\\|)?=(?![=>~])|\\.store\\(\\s*[:'"]+(?:appium:)?${name}['"]?\\s*,`
// `'app' => …`, `app: …`
const key = (name: string): string =>
  `(?<![\\w.@$])[:'"]*(?:appium:)?${name}(?:['"]?\\s*=>|['"]?:(?!:))`

const BUNDLE_ID = 'bundle_?id'
const OTHER_APPS = /\bother_?apps\b/i
const ASSIGNED = new RegExp(`${assigned(BUNDLE_ID)}|${assigned('app')}`, 'gi')
const BUNDLE_KEY = new RegExp(key(BUNDLE_ID), 'gi')
const APP_KEY = new RegExp(key('app'), 'gi')

// What a generated project does with the app file from the settings
const FROM_SETTINGS =
  /^\s*(parse_)?app_path\(\s*\w+(\[[^\]]*\])*\[\s*['"](appium:)?app['"]\s*\]\s*\)/
const APP_FILE = /^.*\.(app|ipa)\b/i
const MERGED = /\.(merge|update|deep_merge|reverse_merge)!?\s*\(?/i
// The same words there only say which app a command is for
const COMMAND =
  /mobile:|execute_script|\bexpect\b|launch|(activate|terminate|open|query|background)_?app/i

const lineAt = (ruby: string, index: number): string => {
  const end = ruby.indexOf('\n', index)
  return ruby.slice(ruby.lastIndexOf('\n', index - 1) + 1, end < 0 ? undefined : end).trim()
}

/** The start of the line at `index`, and of each line whose bracket is still open there */
function openCalls(ruby: string, index: number): string {
  const startOf = (at: number): number => ruby.lastIndexOf('\n', at - 1) + 1
  const calls = [ruby.slice(startOf(index), index)]
  let depth = 0
  for (let at = index - 1; at >= 0; at--) {
    if (')]}'.includes(ruby[at])) depth++
    else if ('([{'.includes(ruby[at]) && depth-- === 0) {
      calls.push(ruby.slice(startOf(at), at + 1))
      depth = 0
    }
  }
  return calls.join('\n')
}

/** The line that does it; '' when there is none */
export function otherAppIn(ruby: string): string {
  const others = OTHER_APPS.exec(ruby)
  if (others) return lineAt(ruby, others.index)
  for (const found of ruby.matchAll(ASSIGNED)) {
    if (!FROM_SETTINGS.test(ruby.slice(found.index + found[0].length)))
      return lineAt(ruby, found.index)
  }
  for (const found of ruby.matchAll(BUNDLE_KEY))
    if (!COMMAND.test(openCalls(ruby, found.index))) return lineAt(ruby, found.index)
  for (const found of ruby.matchAll(APP_KEY)) {
    const calls = openCalls(ruby, found.index)
    const setting =
      found[0].includes('appium:') ||
      MERGED.test(calls) ||
      APP_FILE.test(ruby.slice(found.index + found[0].length))
    if (setting && !COMMAND.test(calls)) return lineAt(ruby, found.index)
  }
  return ''
}
