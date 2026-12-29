/**
 * A test's full name is its group's name and its own. A recorded test has the same for both:
 * once is enough.
 */
export function plainTestName(fullName: string): string {
  const half = (fullName.length - 1) / 2
  const name = fullName.slice(0, half)
  return name && fullName === `${name} ${name}` ? name : fullName
}
