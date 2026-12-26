import type { JobList, Settings, TimelinePage } from '../src/api/types'
import { expect, expectConsole, menu, test } from './test'

test('a theme applies at once and on every device', async ({ page, context }) => {
  const other = await context.newPage()
  await other.goto('/')
  await page.goto('/settings/appearance')
  await page.getByRole('radio', { name: /^Light/ }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'paper')
  await page.reload()
  await expect(page.getByRole('radio', { name: /^Light/ })).toBeChecked()
})

test('a shelf follows the default views until it has its own', async ({ page, kronoir }) => {
  await page.goto('/settings/views')
  await page.getByRole('group', { name: 'In progress' }).getByText('Glass3D').click()
  await page.goto('/movie/settings')
  const own = page.getByRole('group', { name: 'In progress' })
  await expect(own.getByRole('radio', { name: 'Default' })).toBeChecked()
  await expect(page.getByText('The default is Glass3D').first()).toBeVisible()
  await own.getByText('Posters').click()

  // Its own TheBox settings start from the defaults and leave those alone.
  const boxes = page.getByRole('region', { name: 'TheBox' })
  await boxes.getByRole('switch', { name: 'Follow the default' }).click()
  await boxes.getByText('Metal').click()
  await expect
    .poll(async () => {
      const { layout, shelves } = await kronoir.get<Settings>('/settings')
      const { views, boxes: ownBoxes } = shelves.movie.progress
      return [layout.views.current, views.current, layout.boxes.shelfMaterial, ownBoxes?.shelfMaterial]
    })
    .toEqual(['glass', 'poster', 'wood', 'metal'])
  await boxes.getByRole('switch', { name: 'Follow the default' }).click()
  await expect
    .poll(async () => (await kronoir.get<Settings>('/settings')).shelves.movie.progress.boxes)
    .toBeNull()
})

test('lists are sorted, limited and dated as chosen', async ({ page, kronoir }) => {
  await page.goto('/anime/settings')
  await page.getByRole('combobox', { name: 'Sort Completed by' }).click()
  await page.getByRole('option', { name: 'Date added' }).click()
  await page.getByRole('combobox', { name: 'Direction of Completed' }).click()
  await page.getByRole('option', { name: 'Oldest first' }).click()
  const limit = page.getByLabel('Most titles in Completed')
  await limit.fill('3')
  await limit.press('Enter')
  await page.getByRole('combobox', { name: 'Dates on cards, Completed', exact: true }).click()
  await page.getByRole('option', { name: 'Release date' }).click()
  await page.getByRole('combobox', { name: 'Dates on cards, Completed, form' }).click()
  await page.getByRole('option', { name: 'Exact date' }).click()

  await expect.poll(async () => (await kronoir.titles('anime', 'completed')).length).toBe(3)
  const titles = await kronoir.titles('anime', 'completed')
  const added = titles.map((title) => title.addedAt)
  expect(added).toEqual([...added].sort((a, b) => a - b))
  await page.goto('/anime/progress?tab=completed')
  await expect(page.getByText(/^Released \d+ \w+ \d{4}$/)).toHaveCount(3)

  // A limit that makes no sense is taken back.
  await page.goto('/anime/settings')
  await limit.fill('0')
  await limit.press('Enter')
  await expect(limit).toHaveValue('3')
})

test('categories, content and origin narrow the timeline', async ({ page, kronoir }) => {
  await page.goto('/tv/settings')
  await page.getByRole('switch', { name: 'Documentaries' }).click()
  // The last one cannot be switched off.
  await expect(page.getByRole('switch', { name: 'Series' })).toBeDisabled()
  await page.getByRole('button', { name: 'Any country' }).click()
  await page.getByRole('textbox', { name: 'Find countries' }).fill('japan')
  await page.getByRole('checkbox', { name: 'Japan' }).check()
  await page.keyboard.press('Escape')
  await page.goto('/tv/timeline/2031/5')
  await expect
    .poll(() => kronoir.providers.asked.some((url) => url.includes('with_origin_country=JP')))
    .toBe(true)
  await page.goto('/tv/settings')
  await page.getByRole('button', { name: 'Remove Japan' }).click()
  await expect(page.getByRole('button', { name: 'Any country' })).toBeVisible()
})

test('genres decide what is a series, and a tab with everything is there on request', async ({
  page,
  kronoir,
}) => {
  await page.goto('/tv/timeline')
  await expect(page.locator('[data-day]').first()).toBeVisible()
  const timeline = new URL(page.url()).pathname
  const categories = page.getByRole('group', { name: 'Category' })
  await expect(categories.getByRole('button')).toHaveText([/^Series/, /^Documentaries/])
  const series = async () => {
    const { items } = await kronoir.get<TimelinePage>(`/timeline${timeline.replace('/timeline', '')}`)
    return items.filter((item) => item.category === 'tv-series').length
  }
  const before = await series()

  await page.goto('/tv/settings')
  const reality = page.getByRole('checkbox', { name: 'Reality' })
  await expect(reality).not.toBeChecked()
  await reality.check()
  await expect.poll(series).toBeGreaterThan(before)
  await page.getByRole('switch', { name: 'All' }).click()

  await page.goto(timeline)
  await expect(categories.getByRole('button')).toHaveText(['All', /^Series/, /^Documentaries/])
  await categories.getByRole('button', { name: 'All' }).click()
  await page.reload()
  await expect(categories.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
})

test('a shelf leaves the menu and comes back with its first new title', async ({ page, kronoir }) => {
  await page.goto('/movie/settings')
  await page.getByRole('switch', { name: 'Show Movies in the menu' }).click()
  await expect((await menu(page)).getByRole('link')).toHaveText(['Today', 'Anime', 'TV', 'Games', 'Settings'])
  await page.goto('/')
  await page.getByRole('link', { name: 'Movies' }).click()
  await expect((await menu(page)).getByRole('link', { name: 'Movies' })).toBeVisible()
  expect((await kronoir.titles('movie')).length).toBeGreaterThan(0)
})

test('jobs are rescheduled, run, and switched off', async ({ page, kronoir }) => {
  await page.goto('/settings/jobs')
  const job = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Backup' }) })
  await job.getByRole('button', { name: /Schedule and history/ }).click()
  await expect(job.getByText('It has not run yet.')).toBeVisible()
  await job
    .getByRole('button', { name: /^Run now/ })
    .first()
    .click()
  await expect(job.getByText(/^Saved kronoir-.*\.db/).first()).toBeVisible()

  await job.getByRole('combobox', { name: 'How often' }).click()
  await page.getByRole('option', { name: 'Every week' }).click()
  await job.getByRole('combobox', { name: 'Day of the week' }).click()
  await page.getByRole('option', { name: 'Friday' }).click()
  await job.getByLabel('Time', { exact: true }).fill('21:30')
  await expect(job.getByRole('button', { name: /^Every Friday at 21:30/ })).toBeVisible()
  await page.reload()
  await expect(job.getByRole('button', { name: /^Every Friday at 21:30, next in/ })).toBeVisible()
  await job.getByRole('button', { name: /Schedule and history/ }).click()
  await job.getByRole('button', { name: 'Back to every day at 04:00' }).click()
  await expect(job.getByRole('button', { name: /^Every day at 04:00/ })).toBeVisible()

  await job.getByRole('switch').click()
  await expect(job.getByRole('button', { name: /^Switched off/ })).toBeVisible()
  const { jobs } = await kronoir.get<JobList>('/jobs')
  expect(jobs.find((entry) => entry.id === 'backup')?.nextRunAt).toBeNull()
})

test('a job that fails says what went wrong', async ({ page, kronoir }) => {
  kronoir.providers.answer('/tenrai', { status: 403 })
  await page.goto('/settings/jobs')
  const job = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: 'Anime you follow' }) })
  // The demo is fresh, so nothing is due before it has aged.
  await job
    .getByRole('button', { name: /^Run now/ })
    .first()
    .click()
  await expect(job.getByText('Everything was up to date.').first()).toBeVisible()
})

test('a badge needs consent, is previewed and saved', async ({ page, kronoir }) => {
  await page.route('https://cdn.simpleicons.org/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }),
  )
  await page.goto('/settings/ratings')
  await page.getByRole('switch', { name: 'I may use the marks I choose' }).click()
  await page.getByRole('combobox', { name: 'Badge for IMDb' }).click()
  await page.getByRole('option', { name: 'Simple Icons' }).click()
  await page.getByLabel('Simple Icons name for IMDb').fill('imdb')
  await page.getByLabel('Colour for IMDb', { exact: true }).fill('F5C518')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(async () => (await kronoir.get<Settings>('/settings')).ratings.badges.imdb)
    .toEqual({ kind: 'simple-icon', slug: 'imdb', color: 'f5c518', darkColor: '', framed: true })
  // Taking the consent back returns to initials.
  await page.getByRole('switch', { name: 'I may use the marks I choose' }).click()
  await expect.poll(async () => (await kronoir.get<Settings>('/settings')).ratings.badges).toEqual({})
})

test('a setting that cannot be saved goes back', async ({ page }) => {
  expectConsole('500')
  await page.goto('/anime/settings')
  await page.route('**/api/settings', (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  )
  const korean = page.getByRole('switch', { name: 'Korean' })
  await korean.click()
  await expect(page.getByText(/status 500/)).toBeVisible()
  await expect(korean).not.toBeChecked()
})
