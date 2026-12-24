import type { Page } from '@playwright/test'
import { expect, test } from './test'

/** Browsers under test are always visible, so this plays being hidden. */
async function canHide(page: Page, state: 'visible' | 'hidden') {
  await page.addInitScript((first) => {
    let state = first
    Object.defineProperty(document, 'visibilityState', { get: () => state })
    addEventListener('show-page', (event) => {
      state = (event as CustomEvent<typeof state>).detail
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }, state)
}
const show = (page: Page, state: 'visible' | 'hidden') =>
  page.evaluate((detail) => dispatchEvent(new CustomEvent('show-page', { detail })), state)

test('changes from elsewhere show up by themselves', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('tv')
  await page.goto('/tv/progress')
  const card = page.getByRole('button', { name: title!.title, exact: true })
  await expect(card).toBeVisible()
  await kronoir.track('tv', title!.id, 'watching', 'finished')
  await expect(card).toHaveCount(0)
})

test('nothing is missed while a page is still connecting', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('tv')
  let connect = () => {}
  const waiting = new Promise<void>((resolve) => (connect = resolve))
  await page.route('**/api/events', async (route) => {
    await waiting
    await route.continue()
  })
  await page.goto('/tv/progress')
  const card = page.getByRole('button', { name: title!.title, exact: true })
  await expect(card).toBeVisible()
  await kronoir.track('tv', title!.id, 'watching', 'finished')
  await kronoir.settings({ theme: 'paper' })
  await expect(card).toBeVisible()
  connect()
  await expect(card).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
})

test('a hidden tab gives up its connection and catches up later', async ({ page, kronoir }) => {
  const [first, second] = await kronoir.titles('tv')
  await page.clock.install()
  await canHide(page, 'visible')
  await page.goto('/tv/progress')
  const card = (title: string) => page.getByRole('button', { name: title, exact: true })
  await expect(card(first!.title)).toBeVisible()
  const closed = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/api/events'))
  await show(page, 'hidden')
  await page.clock.runFor(11_000)
  await closed
  await kronoir.track('tv', first!.id, 'watching', 'finished')
  await expect(card(first!.title)).toBeVisible()
  await show(page, 'visible')
  await expect(card(first!.title)).toHaveCount(0)
  await kronoir.track('tv', second!.id, 'watching', 'finished')
  await expect(card(second!.title)).toHaveCount(0)
})

test('a tab opened in the background is current when it is first seen', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('tv')
  await canHide(page, 'hidden')
  await page.goto('/tv/progress')
  const card = page.getByRole('button', { name: title!.title, exact: true })
  await expect(card).toBeVisible()
  await kronoir.track('tv', title!.id, 'watching', 'finished')
  await show(page, 'visible')
  await expect(card).toHaveCount(0)
})
