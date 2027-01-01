import { offerCovers, steamGame } from './covers'
import { expect, menu, test } from './test'

test('no page scrolls sideways', async ({ page, kronoir }) => {
  const width = 360
  await page.setViewportSize({ width, height: 780 })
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
    // The box above the pictures points at the one that is chosen, here the last in its row.
    if (path === `/game/${game.id}`) await page.locator('.achievement-piece').nth(5).tap()
    // A phone zooms out until everything fits, and `innerWidth` with it.
    const extra = (await page.evaluate(() => document.documentElement.scrollWidth)) - width
    expect(extra, `${path} is ${extra}px too wide`).toBeLessThanOrEqual(0)
  }
})

test('everything is in reach without a pointer that hovers', async ({ page }) => {
  await page.goto('/movie/progress')
  const views = page.getByRole('navigation', { name: 'Movies' })
  await views.getByRole('link', { name: 'Timeline' }).tap()
  await expect(page.getByRole('button', { name: 'Time map' })).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Open the strip of days' })).toBeInViewport()
  await views.getByRole('link', { name: 'Movies settings' }).tap()
  await expect(page.getByRole('heading', { name: 'Movies settings' })).toBeVisible()
  await (await menu(page)).getByRole('button', { name: 'Search' }).tap()
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.getByRole('button', { name: 'Close' }).tap()
  await (await menu(page)).getByRole('link', { name: 'Settings' }).tap()
  await expect(page.getByRole('link', { name: 'Appearance' })).toBeVisible()
  // Only a shelf has views.
  await expect(page.getByRole('link', { name: 'Journey' })).toHaveCount(0)
})

test('a tap takes a box out, and one outside puts it away', async ({ page, kronoir }) => {
  await kronoir.settings({ shelves: { anime: { progress: { views: { current: 'boxes' } } } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const box = page.locator('.box').filter({ hasText: title!.title }).first()
  const { x, y, width, height } = (await box.locator('.box-front').boundingBox())!
  await page.touchscreen.tap(x + width / 2, y + height / 2)
  await expect(box).toHaveAttribute('data-open', 'true')
  await page.touchscreen.tap(120, 96)
  await expect(box).toHaveAttribute('data-open', 'false')
})

test('a title opens in a sheet that leaves the page behind it alone', async ({ page, kronoir }) => {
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

test('the covers of a game to choose from fit on the screen', async ({ page, kronoir }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const game = await steamGame(kronoir)
  offerCovers(kronoir, game.appId)
  await page.goto(`/game/${game.id}`)
  await page.getByRole('button', { name: 'Change the cover' }).tap()
  const second = page.getByRole('button', { name: 'Cover by Otto' })
  await expect(second).toBeInViewport({ ratio: 1 })
  const covers = (await page.getByRole('dialog', { name: `Covers of ${game.title}` }).boundingBox())!
  expect(covers.x).toBeGreaterThanOrEqual(0)
  expect(covers.x + covers.width).toBeLessThanOrEqual(360)
  await second.tap()
  await expect(page.locator('.packing-cover img')).toHaveAttribute('src', '/api/covers/pictures/12')
})
