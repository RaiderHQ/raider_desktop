import { expect, type Page } from '@playwright/test'

/**
 * Presses Run for the opt-in real-gem specs. When the project's packages are missing the app
 * asks, and this says yes only with GEM_HOME set to a folder of the test's own: a test never
 * installs into the Ruby of whoever runs it.
 */
export async function runInstallingWhenAsked(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  const question = page.getByTestId('install-packages')
  const going = page
    .getByTestId('run-phase')
    .filter({ hasText: /Running|Passed|Failed|Couldn't run/ })
  await expect(question.or(going)).toBeVisible({
    timeout: 3 * 60_000
  })
  if (!(await question.isVisible())) return
  if (!process.env.GEM_HOME) {
    throw new Error('Packages are missing. Set GEM_HOME and GEM_PATH to a throwaway folder first.')
  }
  await expect(question).toContainText(process.env.BUNDLE_PATH ?? process.env.GEM_HOME)
  await question.getByRole('button', { name: 'Install', exact: true }).click()
}
