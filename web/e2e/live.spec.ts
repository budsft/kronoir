import type { Page } from '@playwright/test'
import type { CreatedToken, Settings, TimelinePage } from '../src/api/types'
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

test('a page can be used while it is read again, however long that takes', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('movie')
  await page.goto('/movie/progress')
  await page.getByRole('button', { name: title!.title }).first().click()
  const dialog = page.getByRole('dialog', { name: title!.title })
  await dialog.getByRole('button', { name: 'Finish' }).click()
  await dialog.getByRole('button', { name: 'Write a review' }).click()

  let answer = () => {}
  const answered = new Promise<void>((resolve) => (answer = resolve))
  let asked = 0
  await page.route(/\/api\/(titles|progress|overview)/, async (route) => {
    asked += 1
    await answered
    // The page may be gone by then.
    await route.continue().catch(() => {})
  })
  // News, as from another device.
  await kronoir.track('movie', title!.id, 'finished', 'watching')
  await expect.poll(() => asked).toBeGreaterThan(1)

  await dialog.getByRole('radio', { name: '4 stars' }).check()
  const liked = dialog.getByRole('button', { name: 'Liked it' })
  await liked.click()
  await expect(liked).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByLabel('Impression').fill('Two rooms')
  await expect(dialog.getByText('9 of 280')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // What was asked for still arrives.
  await expect(page.getByRole('button', { name: title!.title })).toHaveCount(0)
  answer()
  await expect(page.getByRole('button', { name: title!.title }).first()).toBeVisible()
})

test('a game that is played goes to Playing by itself, unless that is switched off', async ({
  page,
  kronoir,
}) => {
  // Games that are out, from this month or the one before.
  const today = new Date()
  const months = await Promise.all(
    [0, 1].map((back) => {
      const month = new Date(today.getFullYear(), today.getMonth() - back, 1)
      return kronoir.get<TimelinePage>(`/timeline/game/${month.getFullYear()}/${month.getMonth() + 1}`)
    }),
  )
  const [first, second] = months
    .flatMap((month) => month.items)
    .filter((item) => item.status === 'planned' && item.steam && Date.parse(item.releasedOn!) < Date.now())
  const created = await kronoir.api.post('/api/account/tokens', { data: { name: 'PC', scope: 'ingest' } })
  const { secret } = (await created.json()) as CreatedToken
  /** What Krotrek sends when a game has ended. */
  const play = async (appId: number) => {
    const sent = await kronoir.api.post('/api/v1/sync/progress', {
      headers: { authorization: `Bearer ${secret}` },
      data: {
        source: 'steam',
        sourceGameId: String(appId),
        sessions: [{ sessionId: crypto.randomUUID(), durationSeconds: 1800, endedAt: Date.now() }],
      },
    })
    expect(sent.ok(), await sent.text()).toBe(true)
  }
  await page.goto('/game/progress')
  const card = (title: string) => page.getByRole('button', { name: title, exact: true })
  await expect(page.locator('article').first()).toBeVisible()
  await expect(card(first!.title)).toHaveCount(0)
  await play(first!.steam!.appId)
  await expect(card(first!.title).first()).toBeVisible()

  await page.goto('/settings/connections')
  await page.getByRole('switch', { name: 'Add the games I play' }).click()
  await expect.poll(async () => (await kronoir.get<Settings>('/settings')).activity.startPlayed).toBe(false)
  await play(second!.steam!.appId)
  await page.goto('/game/progress')
  await expect(card(first!.title).first()).toBeVisible()
  await expect(card(second!.title)).toHaveCount(0)
})
