import type { Page } from '@playwright/test'
import type { TimelinePage, Settings } from '../src/api/types'
import { expect, expectConsole, menu, test } from './test'

const card = (page: Page, id: number) => page.locator(`[data-title="${id}"]`)
const today = () => new Date().toISOString().slice(0, 10)
/** The day at the top of the window. */
const reading = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>('[data-day]')].findLast(
        (day) => day.getBoundingClientRect().top <= 160,
      )?.dataset.day,
  )

/** Titles nobody decided about yet, from the timeline that opens first. */
async function open(page: Page, get: (path: string) => Promise<TimelinePage>, media: string) {
  await page.goto(`/${media}/timeline`)
  await expect(page.locator('[data-day]').first()).toBeVisible()
  const [year, period] = new URL(page.url()).pathname.split('/').slice(-2)
  const number = { winter: 1, spring: 2, summer: 3, fall: 4 }[period!] ?? Number(period)
  const timeline = await get(`/timeline/${media}/${year}/${number}`)
  return timeline.items
}

test('a timeline opens at today and comes back to the day that was read', async ({ page, kronoir }) => {
  const items = await open(page, (path) => kronoir.get(path), 'anime')
  const dates = [...new Set(items.map((item) => item.releasedOn!))].sort()
  const next = dates.find((date) => date >= today()) ?? dates.at(-1)!
  await expect(page.locator(`[data-day="${next}"]`)).toBeInViewport()
  // The address does not keep the way it was reached.
  await expect(page).toHaveURL(/\/anime\/timeline\/\d{4}\/\w+$/)

  await page.evaluate(() => scrollTo(0, 1600))
  await expect.poll(() => reading(page)).not.toBe(next)
  const day = await reading(page)
  await (await menu(page)).getByRole('link', { name: 'Today' }).click()
  await expect(page.getByRole('heading', { name: 'On today' })).toBeVisible()
  await page.goto('/anime/progress')
  await page.getByRole('button', { name: 'Menu' }).hover()
  await page.getByRole('link', { name: 'Timeline', exact: true }).click()
  await expect.poll(() => reading(page)).toBe(day)
})

test('going back from a title restores the exact place', async ({ page, kronoir }) => {
  await open(page, (path) => kronoir.get(path), 'anime')
  await page.evaluate(() => scrollTo(0, 1200))
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(1200)
  await page.locator('[data-title] h3 button >> visible=true').nth(12).click()
  const place = await page.evaluate(() => scrollY)
  await page.getByRole('link', { name: 'Open the full page' }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(place)
})

test('a title can be watched or skipped from its card, and a skip undone', async ({ page, kronoir }) => {
  const items = await open(page, (path) => kronoir.get(path), 'tv')
  const [first, second] = items.filter((item) => item.status === 'planned' && item.category === 'tv-series')
  await card(page, first!.id).hover()
  await page
    .getByRole('button', { name: `Skip ${first!.title}` })
    .first()
    .click()
  await expect(card(page, first!.id).getByText('Skipped')).toBeAttached()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card(page, first!.id).getByText('Skipped')).toHaveCount(0)

  await card(page, second!.id).hover()
  await card(page, second!.id)
    .getByRole('button', { name: /^Watch/ })
    .click()
  await expect(card(page, second!.id).getByText('Watching')).toBeAttached()
  const status = async () =>
    (await kronoir.get<{ card: { status: string } }>(`/titles/tv/${second!.id}`)).card.status
  await expect.poll(status).toBe('watching')
})

test('a day is settled at once, and hiding its titles does not change the count', async ({
  page,
  kronoir,
}) => {
  const items = await open(page, (path) => kronoir.get(path), 'movie')
  const date = items.find((item) => item.status === 'planned')!.releasedOn!
  const day = page.locator(`[data-day="${date}"]`)
  await day.getByRole('button', { name: /not started$/ }).click()
  await expect(page.getByText(/^Skipped \d+ titles?$/)).toBeVisible()
  await expect(day.getByRole('button', { name: /not started$/ })).toHaveCount(0)
  const count = page.getByText(/^\d+ of \d+ settled$/).first()
  const before = await count.innerText()
  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByRole('switch', { name: 'Skipped titles' }).click()
  await expect(page.getByText('Skipped', { exact: true })).toHaveCount(0)
  expect(await count.innerText()).toBe(before)
})

test('games hidden for their few reviews can be skipped by the day and by the month', async ({
  page,
  kronoir,
}) => {
  await kronoir.settings({ timeline: { steamMinimumEnabled: true, steamMinimum: 99_999 } })
  const items = await open(page, (path) => kronoir.get(path), 'game')
  await page.getByRole('group', { name: 'Category' }).getByRole('button', { name: 'Steam' }).click()
  const waiting = items.filter((item) => item.category === 'steam' && item.status === 'planned')
  const statuses = async () => {
    const [year, month] = new URL(page.url()).pathname.split('/').slice(-2)
    const { items } = await kronoir.get<TimelinePage>(`/timeline/game/${year}/${Number(month)}`)
    return waiting.map(({ id }) => items.find((item) => item.id === id)!.status)
  }

  // A day of which nothing shows is still there, and gone once it is settled.
  const date = waiting.find(
    ({ releasedOn }) =>
      !items.some(
        (item) =>
          item.category === 'steam' &&
          item.releasedOn === releasedOn &&
          ['watching', 'stashed', 'finished'].includes(item.status),
      ),
  )!.releasedOn
  const day = page.locator(`[data-day="${date}"]`)
  await expect(day.getByText('Hidden by your filter')).toBeVisible()
  await expect(day.locator('[data-title]')).toHaveCount(0)
  await day.getByRole('button', { name: /not started$/ }).click()
  await expect(day).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(day).toBeVisible()
  await expect.poll(statuses).toEqual(waiting.map(() => 'planned'))

  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByRole('button', { name: `Skip ${waiting.length}`, exact: true }).click()
  await expect(page.getByText('Hidden by your filter')).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Skipped titles' })).toBeVisible()
  await expect.poll(statuses).toEqual(waiting.map(() => 'skipped'))
})

test('the chosen category stays, unless a title from elsewhere is in another', async ({ page, kronoir }) => {
  const items = await open(page, (path) => kronoir.get(path), 'game')
  const categories = page.getByRole('group', { name: 'Category' })
  await categories.getByRole('button', { name: 'Nintendo' }).click()
  await page.reload()
  await expect(categories.getByRole('button', { name: 'Nintendo' })).toHaveAttribute('aria-pressed', 'true')

  const listed = new Set((await kronoir.titles('game')).map((item) => item.id))
  const elsewhere = items.find((item) => item.category === 'steam' && listed.has(item.id))!
  await page.goto('/game/progress')
  await page
    .getByRole('link', { name: `Show ${elsewhere.title} on the timeline` })
    .first()
    .click()
  await expect(card(page, elsewhere.id)).toBeInViewport()
  await expect(card(page, elsewhere.id).locator('.landing')).toBeVisible()
  await expect(categories.getByRole('button', { name: 'Steam' })).toHaveAttribute('aria-pressed', 'true')
  await expect(card(page, elsewhere.id).locator('.landing')).toHaveCount(0)
})

test('the time map goes to a day by keyboard and by hand', async ({ page, kronoir }) => {
  const items = await open(page, (path) => kronoir.get(path), 'anime')
  const dates = [...new Set(items.map((item) => item.releasedOn!))].sort()
  // Its button waits in the corner until the pointer comes near.
  const corner = async () => {
    const { width, height } = page.viewportSize()!
    await page.mouse.move(width - 60, height - 60)
    await page.getByRole('button', { name: 'Time map' }).click()
  }
  await corner()
  const dial = page.getByRole('slider', { name: 'Day on the dial' })
  await expect(dial).toBeFocused()
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(dial).toHaveCount(0)
  await expect.poll(() => reading(page)).toBe(dates[1])

  await corner()
  await expect(dial).toBeFocused()
  await page.waitForTimeout(750)
  const box = (await dial.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y - box.height * 0.3)
  await page.mouse.down()
  // Half way round is the middle of the season.
  await page.mouse.move(x + box.width * 0.3, y, { steps: 6 })
  await page.mouse.move(x, y + box.height * 0.3, { steps: 6 })
  await page.mouse.up()
  await expect(dial).toHaveCount(0)
  const middle = new Date((Date.parse(dates[0]!) + Date.parse(dates.at(-1)!)) / 2).toISOString().slice(0, 7)
  await expect.poll(() => reading(page).then((day) => day?.slice(0, 7))).toBe(middle)
})

test('the strip of days comes out of the right edge and moves the page', async ({ page, kronoir }) => {
  const items = await open(page, (path) => kronoir.get(path), 'anime')
  const dates = [...new Set(items.map((item) => item.releasedOn!))].sort()
  const { width, height } = page.viewportSize()!
  const button = page.getByRole('button', { name: 'Open the strip of days' })
  const seen = () => button.evaluate((element) => element.getBoundingClientRect().right <= innerWidth)
  await page.mouse.move(width / 2, height / 2)
  await expect.poll(seen).toBe(false)
  await page.mouse.move(width - 40, height / 2)
  await expect.poll(seen).toBe(true)
  await button.click()

  const strip = page.getByRole('slider', { name: 'Day', exact: true })
  await page.waitForTimeout(600)
  const area = (await strip.boundingBox())!
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await page.mouse.down()
  await page.mouse.move(area.x + area.width / 2, area.y + 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => reading(page)).toBe(dates[0])
  await strip.press('ArrowDown')
  await expect.poll(() => reading(page)).toBe(dates[1])

  // It stays while the page is read, and goes when it is told to.
  await page.mouse.move(width / 2, height / 2)
  await page.waitForTimeout(700)
  await expect(strip).toBeInViewport()
  await strip.press('Escape')
  await expect(button).toBeFocused()
})

test('the picker goes between the years on the shelf and takes a season off it', async ({
  page,
  kronoir,
}) => {
  kronoir.providers.answer('/tenrai/seasons/', { body: { data: [], pagination: { has_next_page: false } } })
  await page.goto('/anime/timeline/1998/spring')
  await expect(page.getByRole('heading', { name: 'A quiet season' })).toBeVisible()
  await page.goto('/anime/timeline/1999/fall')
  await page.getByRole('button', { name: /Choose another season/ }).click()
  await page.getByRole('group', { name: 'Years on your shelf' }).getByRole('button', { name: '1998' }).click()
  await expect(page.getByRole('textbox', { name: 'Year' })).toHaveValue('1998')
  await page.getByRole('listitem').filter({ hasText: 'Spring' }).hover()
  await page.getByRole('button', { name: 'Stop refreshing Spring 1998' }).click()
  await expect(page.getByRole('button', { name: '1998', exact: true })).toHaveCount(0)
  const added = await kronoir.get<{ year: number }[]>('/timeline/anime')
  expect(added.some((period) => period.year === 1998)).toBe(false)
})

test('a month that was never opened fills up while it is read', async ({ page, kronoir }) => {
  const results = [
    {
      id: 9001,
      title: 'The Far Shore',
      release_date: '2031-03-07',
      genre_ids: [18],
      original_language: 'en',
    },
    { id: 9002, title: 'Low Water', release_date: '2031-03-21', genre_ids: [18], original_language: 'en' },
  ]
  kronoir.providers.answer('/tmdb/discover/movie', { body: { total_pages: 1, results } })
  await page.goto('/movie/timeline/2031/3')
  await expect(page.getByRole('button', { name: 'The Far Shore', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Low Water', exact: true })).toBeVisible()
})

test('a provider that is down is named, and asked again on request', async ({ page, kronoir }) => {
  kronoir.providers.answer('/tmdb/discover/movie', { status: 403 })
  await page.goto('/movie/timeline/2031/4')
  await expect(page.getByRole('alert')).toContainText('TMDB refused the request')
  const results = [
    { id: 9003, title: 'Ebb', release_date: '2031-04-02', genre_ids: [18], original_language: 'en' },
  ]
  kronoir.providers.answer('/tmdb/discover/movie', { body: { total_pages: 1, results } })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Ebb', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a change that cannot be saved is taken back', async ({ page, kronoir }) => {
  expectConsole('500')
  const items = await open(page, (path) => kronoir.get(path), 'tv')
  const title = items.find((item) => item.status === 'planned' && item.category === 'tv-series')!
  await page.route('**/api/library/**', (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: 'internal_error', message: 'internal server error' } },
    }),
  )
  await card(page, title.id).hover()
  await card(page, title.id).getByRole('button', { name: /^Skip/ }).click()
  await expect(page.getByText('Internal server error.')).toBeVisible()
  await expect(card(page, title.id).getByText('Skipped')).toHaveCount(0)
})

test('a title is pointed out in the way that was chosen, and nothing of it is left', async ({
  page,
  kronoir,
}) => {
  test.slow()
  const [title] = await kronoir.titles('movie')
  const travel = async () => {
    await page.goto('/movie/progress')
    await page
      .getByRole('link', { name: `Show ${title!.title} on the timeline` })
      .first()
      .click()
  }
  const landing = card(page, title!.id).locator('.landing')
  await page.goto('/settings/views')
  const looks = page.getByRole('group', { name: 'Landing on a timeline' })
  await expect(looks.getByRole('radio', { name: 'Heartbeat' })).toBeChecked()
  await looks.getByRole('radio', { name: 'From the date' }).check()
  // The preview shows at once what was chosen.
  await expect(page.locator('[data-landing="date"]')).toBeVisible()
  await expect(page.locator('.landing-line')).toHaveCount(1)
  await expect.poll(async () => (await kronoir.get<Settings>('/settings')).layout.landing).toBe('date')
  await travel()
  await expect(landing).toHaveAttribute('data-landing', 'date')
  await expect(card(page, title!.id)).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.landing-line')).toHaveCount(1)
  await expect(landing).toHaveCount(0)
  await expect(page.locator('.landing-line, .landing-day')).toHaveCount(0)

  // Leaving in the middle of it takes the line along.
  await travel()
  await expect(page.locator('.landing-line')).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole('link', { name: 'Stash' })).toBeVisible()
  await expect(page.locator('.landing-line')).toHaveCount(0)

  for (const look of ['light', 'wave', 'down', 'trace', 'heartbeat'] as const) {
    await kronoir.settings({ layout: { landing: look } })
    await travel()
    await expect(landing).toHaveAttribute('data-landing', look)
    const others = await page.evaluate(
      () =>
        document
          .getAnimations()
          .filter((one) => !(one instanceof CSSAnimation || one instanceof CSSTransition)).length,
    )
    expect(others > 0, look).toBe(look === 'wave')
  }
})

test('without movement, a title is only marked', async ({ page, kronoir }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await kronoir.settings({ layout: { landing: 'date' } })
  const [title] = await kronoir.titles('movie')
  await page.goto('/movie/progress')
  await page
    .getByRole('link', { name: `Show ${title!.title} on the timeline` })
    .first()
    .click()
  await expect(card(page, title!.id).locator('.landing')).toHaveCSS('outline-style', 'solid')
  await expect(card(page, title!.id)).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.landing-line')).toHaveCount(0)
})
