import { expect, expectConsole, menu, test } from './test'

test('shelves answer while typing, the provider follows', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('anime')
  const found = {
    mal_id: 5501,
    title: `${title!.title} Returns`,
    type: 'TV',
    aired: { from: '2027-01-08T00:00:00+00:00' },
  }
  kronoir.providers.answer('/tenrai/anime?', {
    body: { data: [found], pagination: { has_next_page: false } },
  })
  await page.goto('/anime/progress')
  await page.keyboard.press('Control+k')
  const search = page.getByRole('dialog', { name: 'Search' })
  await expect(search.getByRole('searchbox')).toBeFocused()
  // Small mistakes are forgiven.
  await page.keyboard.type(title!.title.replace(/(.)(.)$/, '$2$1').toLowerCase())
  await expect(search.getByRole('region', { name: 'On your shelves' })).toContainText(title!.title)
  await expect(search.getByRole('region', { name: 'All of Anime' })).toContainText(found.title)

  // The arrow keys walk through the results.
  await page.keyboard.press('ArrowDown')
  await expect(search.getByRole('button', { name: title!.title }).first()).toBeFocused()
  await search.getByRole('button', { name: found.title }).click()
  const panel = page.getByRole('dialog', { name: found.title })
  await panel.getByRole('button', { name: 'Watch' }).click()
  await expect(panel.getByRole('button', { name: 'Stash' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: /^Upcoming/ }).click()
  await expect(page.getByRole('button', { name: found.title })).toBeVisible()
})

test('a search that is repeated shows its own results', async ({ page, kronoir }) => {
  kronoir.providers.answer('/tenrai/anime?', { body: { data: [], pagination: { has_next_page: false } } })
  const [first, second] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  await page.keyboard.press('Control+k')
  const known = page.getByRole('region', { name: 'On your shelves' })
  for (const { title } of [first!, second!, first!, second!]) {
    await page.getByRole('searchbox').fill(title)
    await expect(known.getByRole('button', { name: title }).first()).toBeVisible()
  }
})

test('saved titles are found while the provider is down', async ({ page, kronoir }) => {
  expectConsole('502')
  const [game] = await kronoir.titles('game')
  kronoir.providers.answer('/', { status: 403 })
  await page.goto('/game/progress')
  await (await menu(page)).getByRole('button', { name: 'Search' }).click()
  await page.getByRole('searchbox').fill(game!.title)
  const search = page.getByRole('dialog', { name: 'Search' })
  await expect(search.getByRole('alert')).toContainText('Games could not be searched')
  await search.getByRole('button', { name: game!.title }).first().click()
  const panel = page.getByRole('dialog', { name: game!.title })
  await panel.getByRole('button', { name: 'Stash' }).click()
  await expect(panel.getByText(/^Stashed/)).toBeVisible()
})

test('a finished title is shown in the journey', async ({ page, kronoir }) => {
  const [title] = (await kronoir.titles('movie', 'completed')).toReversed()
  // A slow machine still gets as far as asking the provider.
  kronoir.providers.answer('/tmdb/search/movie', { body: { results: [] } })
  await page.goto('/')
  await page.keyboard.press('Control+k')
  await page.getByRole('button', { name: 'Movies' }).click()
  await page.getByRole('searchbox').fill(title!.title)
  await page
    .getByRole('link', { name: `Show ${title!.title} in your journey` })
    .first()
    .click()
  await expect(page.getByRole('region', { name: 'Your Movies journey' })).toBeVisible()
  await expect(page.locator('.arrival')).toBeInViewport()
})
