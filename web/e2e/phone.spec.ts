import { expect, test } from './test'

test('no page scrolls sideways', async ({ page, kronoir }) => {
  const game = (await kronoir.titles('game')).find((item) => item.activity)!
  const settings = ['appearance', 'views', 'ratings', 'jobs', 'account', 'connections', 'about']
  const paths = [
    '/',
    '/anime/progress',
    '/game/timeline',
    '/tv/journey',
    '/game/settings',
    `/game/${game.id}`,
    ...settings.map((name) => `/settings/${name}`),
  ]
  for (const path of paths) {
    await page.goto(path)
    await expect(page.getByRole('heading').first()).toBeVisible()
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    expect(extra, `${path} is ${extra}px too wide`).toBeLessThanOrEqual(0)
  }
})

test('search and settings are in reach on every shelf', async ({ page }) => {
  await page.goto('/movie/progress')
  await page.getByRole('button', { name: 'Search' }).tap()
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('button', { name: 'Close' }).tap()
  await page.getByRole('link', { name: 'Movies settings' }).tap()
  await expect(page.getByRole('heading', { name: 'Movies settings' })).toBeVisible()
  await page.getByRole('link', { name: 'Today' }).tap()
  await page.getByRole('link', { name: 'Settings' }).tap()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
})

test('a tap takes a box out, and one outside puts it away', async ({ page, kronoir }) => {
  await kronoir.settings({ shelves: { anime: { progress: { views: { current: 'boxes' } } } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const box = page.locator('.box').filter({ hasText: title!.title }).first()
  await box.getByRole('button', { name: `Take out ${title!.title}` }).tap()
  await expect(box).toHaveAttribute('data-state', 'open')
  await page.getByRole('heading', { name: 'On the air' }).tap()
  await expect(box).toHaveAttribute('data-state', 'closed')
})

test('the panel is a sheet that leaves the page behind it alone', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('tv')
  await page.goto('/tv/progress')
  await page.getByRole('button', { name: title!.title }).first().tap()
  const sheet = page.getByRole('dialog', { name: title!.title })
  await expect(sheet).toBeVisible()
  await page.waitForTimeout(350)
  const area = (await sheet.boundingBox())!
  const view = page.viewportSize()!
  expect(Math.round(area.y + area.height)).toBe(view.height)
  expect(Math.round(area.width)).toBe(view.width)
})
