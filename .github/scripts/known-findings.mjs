// Runs a check and fails only on findings that aren't in .github/known yet, so old ones can wait.
// Usage: node .github/scripts/known-findings.mjs <lint|types|workflows> [--update]
// --update writes the list again: run it after fixing old findings.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const run = (command, args) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 1e9,
    shell: process.platform === 'win32'
  })
  if (error) throw error
  return { status, stdout, stderr }
}
const json = ({ stdout, stderr }) => {
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error(`The check didn't work:\n${stderr || stdout}`)
  }
}

// Each finding is { key, detail }. The key has no line number, so moving code isn't a new finding
const CHECKS = {
  // Formatting isn't a gate: some files on main were never formatted
  lint: () =>
    json(
      run('npx', ['eslint', '.', '--ext', '.js,.jsx,.cjs,.mjs,.ts,.tsx,.cts,.mts', '-f', 'json'])
    ).flatMap(({ filePath, messages }) =>
      messages
        .filter(({ ruleId }) => ruleId !== 'prettier/prettier')
        .map(({ ruleId, line, message }) => {
          const file = path.relative(process.cwd(), filePath).split(path.sep).join('/')
          return { key: `${file} ${ruleId ?? 'error'}`, detail: `${file}:${line} ${message}` }
        })
    ),
  types: () => {
    const { status, stdout, stderr } = run('npx', [
      'tsc',
      '-p',
      'tsconfig.test.json',
      '--pretty',
      'false'
    ])
    const found = [...stdout.matchAll(/^(\S+)\(\d+,\d+\): error (TS\d+): .*$/gm)]
    if (status && !found.length) throw new Error(`The check didn't work:\n${stderr || stdout}`)
    return found.map(([detail, file, code]) => ({ key: `${file} ${code}`, detail }))
  },
  workflows: () =>
    json(
      run('zizmor', ['--offline', '--format', 'json', '--no-exit-codes', '.github/workflows'])
    ).map(({ ident, desc, locations }) => {
      const { symbolic, concrete } =
        locations.find((l) => l.symbolic.kind === 'Primary') ?? locations[0]
      const file = symbolic.key.Local.verbatim_path.replace(/^\.\//, '')
      const line = concrete.location.start_point.row + 1
      return { key: `${file} ${ident}`, detail: `${file}:${line} ${desc}` }
    })
}

const [name, option] = process.argv.slice(2)
if (!CHECKS[name]) {
  console.error('known-findings.mjs <lint|types|workflows> [--update]')
  process.exit(2)
}

const found = new Map()
for (const { key, detail } of CHECKS[name]()) found.set(key, [...(found.get(key) ?? []), detail])
const list = `.github/known/${name}.txt`
const total = [...found.values()].flat().length

if (option === '--update') {
  const lines = [...found].map(([key, details]) => `${details.length} ${key}`)
  writeFileSync(
    list,
    lines.sort((a, b) => (a.slice(a.indexOf(' ')) < b.slice(b.indexOf(' ')) ? -1 : 1)).join('\n') +
      '\n'
  )
  console.log(`${total} known findings written to ${list}`)
  process.exit(0)
}

const known = new Map(
  (existsSync(list) ? readFileSync(list, 'utf8') : '')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => [line.slice(line.indexOf(' ') + 1), Number(line.split(' ')[0])])
)
const more = [...found].filter(([key, details]) => details.length > (known.get(key) ?? 0))
for (const [key, details] of more) {
  console.error(`${key}: ${details.length}, and ${known.get(key) ?? 0} known`)
  for (const detail of details) console.error(`  ${detail}`)
}
const fixed = [...known].filter(([key, count]) => (found.get(key)?.length ?? 0) < count).length
if (fixed)
  console.log(
    `Some known findings are gone. Shorten the list with: node ${process.argv[1].split(/[\\/]/).slice(-3).join('/')} ${name} --update`
  )
if (more.length) process.exit(1)
console.log(`No new ${name} findings (${total} known).`)
