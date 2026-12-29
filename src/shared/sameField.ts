/** What a field is called and found by, such as { id: 'pw', label: 'Password' } */
export type FieldNames = Record<string, string>

// Many fields share these, so they only tell two fields apart
const NOT_ENOUGH = ['placeholder', 'called', 'labelled']

/**
 * Whether these are the names of one field: they share one, and none differs. When in doubt they
 * are two. Taking an ordinary field for a password field loses what is typed into it, which is
 * worse than not knowing a password field again.
 */
export function isSameField(a: FieldNames, b: FieldNames): boolean {
  const shared = Object.keys(a).filter((key) => b[key] !== undefined)
  return shared.every((key) => a[key] === b[key]) && shared.some((key) => !NOT_ENOUGH.includes(key))
}

/** Without the names that another field here has too: those name neither */
export function ownNames(names: FieldNames, others: FieldNames[]): FieldNames {
  return Object.fromEntries(
    Object.entries(names).filter(([key, name]) => !others.some((other) => other[key] === name))
  )
}
