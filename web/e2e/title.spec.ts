import type { Settings } from '../src/api/types'
import { offerCovers, steamGame } from './covers'
import { expect, expectConsole, test, type Kronoir } from './test'

test('a review is written, changed and deleted', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('movie')
  await page.goto(`/movie/${title!.id}`)
  await page.getByRole('button', { name: 'Write a review' }).click()
  const form = page.getByRole('form', { name: `Review of ${title!.title}` })
  await form.getByRole('radio', { name: '4.5 stars' }).check()
  await form.getByRole('button', { name: 'Liked it' }).click()
  await form.getByLabel('Impression').fill('Two rooms, one lamp.')
  await form.getByRole('button', { name: 'Save review' }).click()
  await expect(page.getByText('Two rooms, one lamp.')).toBeVisible()
  // The own rating joins the others.
  await expect(page.getByText('Your rating')).toBeVisible()

  await page.reload()
  await expect(page.getByRole('img', { name: '4.5 out of 5 stars' })).toBeVisible()
  await page.getByRole('button', { name: 'Edit' }).click()
  await form.getByRole('button', { name: 'Liked it' }).click()
  await form.getByRole('button', { name: 'Save review' }).click()
  await expect(form).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('Two rooms, one lamp.')).toBeVisible()
  await expect(page.getByText('Liked it')).toHaveCount(0)

  await page.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete this review?' }).click()
  await expect(page.getByText('You have not reviewed this yet.')).toBeVisible()
})

test('a review that cannot be saved stays in the editor', async ({ page, kronoir }) => {
  expectConsole('500')
  const [title] = await kronoir.titles('movie')
  await page.goto(`/movie/${title!.id}`)
  await page.route('**/review', (route) => route.fulfill({ status: 500, json: {} }))
  await page.getByRole('button', { name: 'Write a review' }).click()
  await page.getByLabel('Impression').fill('Not lost.')
  await page.getByRole('button', { name: 'Save review' }).click()
  await expect(page.getByText(/status 500/)).toBeVisible()
  await expect(page.getByLabel('Impression')).toHaveValue('Not lost.')
  await page.unroute('**/review')
  await page.getByRole('button', { name: 'Save review' }).click()
  await expect(page.getByRole('blockquote')).toHaveText('Not lost.')
})

test('a title is stashed, resumed, finished and reviewed from the dialog', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('tv')
  await page.goto('/tv/progress')
  await page.getByRole('button', { name: title!.title }).first().click()
  const panel = page.getByRole('dialog', { name: title!.title })
  await panel.getByRole('button', { name: 'Stash' }).click()
  await expect(panel.getByText(/^Stashed/)).toBeVisible()
  await expect(panel.locator('.packing-box')).toBeVisible()
  await expect(panel.locator('.packing-box')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Resume' }).click()
  await expect(panel.getByText(/^Watching/)).toBeVisible()
  await panel.getByRole('button', { name: 'Finish' }).click()
  await panel.getByRole('button', { name: 'Write a review' }).click()
  await panel.getByRole('radio', { name: '4 stars' }).check()
  await panel.getByRole('button', { name: 'Save review' }).click()
  await expect(panel.getByRole('img', { name: '4 out of 5 stars' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await page.getByRole('link', { name: /^Completed/ }).click()
  await expect(page.getByRole('button', { name: title!.title }).first()).toBeVisible()
})

test('a title opens in a dialog, or in a panel at the side', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('movie')
  await page.goto('/movie/progress')
  const cover = page.getByRole('button', { name: title!.title }).first()
  const opened = page.getByRole('dialog', { name: title!.title })
  const area = async () => {
    await page.waitForTimeout(700)
    return (await opened.boundingBox())!
  }
  const { width, height } = page.viewportSize()!
  await cover.click()
  const dialog = await area()
  expect(Math.round(dialog.x + dialog.width / 2)).toBe(Math.round(width / 2))
  // While the cover is in the dialog it is missing on the page, and it comes back.
  const art = page.locator('article').first().locator('img, .bg-tint').first()
  await expect(art).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(opened).toHaveCount(0)
  await expect(art).toBeVisible()

  await page.goto('/settings/views')
  await page.getByRole('group', { name: 'Opening a title' }).getByText('Side panel').click()
  await page.goto('/movie/progress')
  await cover.click()
  const panel = await area()
  expect(panel.x + panel.width).toBeGreaterThan(width - 30)
  expect(panel.height).toBeGreaterThan(height - 60)
})

test('the side panel scrolls with the keys, and its bar stays off the round corners', async ({
  page,
  kronoir,
}) => {
  await page.setViewportSize({ width: 1280, height: 560 })
  await kronoir.settings({ layout: { details: 'panel' } })
  const [title] = await kronoir.titles('game')
  await page.goto('/game/progress')
  await page.getByRole('button', { name: title!.title }).first().click()
  const panel = page.getByRole('dialog', { name: title!.title })
  const bar = panel.locator('[data-orientation="vertical"]').first()
  await panel.hover()
  await expect(bar).toHaveAttribute('data-visible', '')
  // It has to stand still to be measured.
  await page.waitForTimeout(400)
  const [outside, inside] = [(await panel.boundingBox())!, (await bar.boundingBox())!]
  const corner = parseFloat(await panel.evaluate((element) => getComputedStyle(element).borderTopRightRadius))
  expect(corner).toBeGreaterThan(0)
  expect(inside.y - outside.y).toBeGreaterThanOrEqual(corner)
  expect(outside.y + outside.height - inside.y - inside.height).toBeGreaterThanOrEqual(corner)
  await page.keyboard.press('PageDown')
  await expect
    .poll(() => panel.locator('[data-scrolls]').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(100)
})

test('the dialog has the look that was chosen, and works in each of them', async ({ page, kronoir }) => {
  // Four looks one after the other, each opened, packed, resumed and closed.
  test.slow()
  const [title] = await kronoir.titles('tv')
  const dialog = page.getByRole('dialog', { name: title!.title })
  const cover = page.locator('article').first().locator('img, .bg-tint').first()
  for (const [name, look] of [
    ['Low and wide', 'wide'],
    ['Side column', 'column'],
    ['Letterhead', 'letterhead'],
    ['Overhang', 'overhang'],
  ] as const) {
    await page.goto('/settings/views')
    await page.getByRole('radio', { name }).check()
    await expect
      .poll(async () => (await kronoir.get<Settings>('/settings')).layout.dialog, { message: name })
      .toBe(look)
    await page.goto('/tv/progress')
    await page.getByRole('button', { name: title!.title }).first().click()
    await expect(dialog).toHaveAttribute('data-look', look)
    await dialog.getByRole('button', { name: 'Stash' }).click()
    await expect(dialog.locator('.packing-box')).toBeVisible()
    await dialog.getByRole('button', { name: 'Resume' }).click()
    await expect(dialog.getByText(/^Watching/).filter({ visible: true })).toHaveCount(1)
    // Nothing that can be pressed is cut off.
    const area = (await dialog.boundingBox())!
    for (const action of ['Close', 'Finish', 'Stash', 'Drop']) {
      const button = (await dialog.getByRole('button', { name: action }).boundingBox())!
      expect(button.y + button.height, `${action} in ${name}`).toBeLessThan(area.y + area.height)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(cover).toBeVisible()
  }
  // A panel has no look.
  await page.goto('/settings/views')
  await page.getByRole('group', { name: 'Opening a title' }).getByText('Side panel').click()
  await expect(page.getByRole('radio', { name: 'Letterhead' })).toBeDisabled()
})

test('a dialog that turns into a panel in a smaller window can still be closed', async ({
  page,
  kronoir,
}) => {
  const [title] = await kronoir.titles('movie')
  await page.goto('/movie/progress')
  await page.getByRole('button', { name: title!.title }).first().click()
  const opened = page.getByRole('dialog', { name: title!.title })
  await expect(opened).toHaveAttribute('data-look', 'letterhead')
  await page.setViewportSize({ width: 700, height: 800 })
  await expect(opened).not.toHaveAttribute('data-look')
  await page.keyboard.press('Escape')
  await expect(opened).toHaveCount(0)
  await expect(page.locator('article').first().locator('img, .bg-tint').first()).toBeVisible()
})

test('a skip is undone from its message, above the dialog that made it', async ({ page, kronoir }) => {
  kronoir.providers.answer('/tmdb/discover/movie', {
    body: {
      total_pages: 1,
      results: [
        { id: 780, title: 'High Water', release_date: '2031-04-02', genre_ids: [], original_language: 'en' },
      ],
    },
  })
  await page.goto('/movie/timeline/2031/4')
  await page.getByRole('button', { name: 'High Water', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'High Water' })
  await dialog.getByRole('button', { name: 'Skip' }).click()
  await expect(dialog.getByText(/^Skipped/)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(dialog.getByText(/^Not started/)).toBeVisible()
})

test('the dialog keeps the page still and returns the focus', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const opener = page.getByRole('button', { name: title!.title }).first()
  const place = () => opener.evaluate((element) => element.getBoundingClientRect().x)
  const before = await place()
  await opener.focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: title!.title })
  await expect(panel).toBeVisible()
  expect(await place()).toBe(before)
  // Pressing Enter twice must not lead away from the page.
  await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused()
  for (let step = 0; step < 24; step++) await page.keyboard.press('Tab')
  expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
})

test('a status that changed elsewhere is shown instead of overwritten', async ({ page, kronoir }) => {
  expectConsole('409')
  const [title] = await kronoir.titles('movie')
  await page.goto(`/movie/${title!.id}`)
  await expect(page.getByRole('button', { name: 'Finish' })).toBeVisible()
  // This page does not hear about it in time.
  await page.route('**/api/titles/**', (route) => route.abort())
  expectConsole('ERR_FAILED')
  await kronoir.track('movie', title!.id, 'watching', 'dropped')
  await page.getByRole('button', { name: 'Finish' }).click()
  await expect(page.getByText(/The page now shows the current state/)).toBeVisible()
  await page.unroute('**/api/titles/**')
  await page.reload()
  await expect(page.getByText(/^Dropped/)).toBeVisible()
})

test('play time and achievements lead from the dialog to their part of the page', async ({
  page,
  kronoir,
}) => {
  const game = (await kronoir.titles('game')).find((item) => item.activity)!
  await page.goto('/game/progress')
  await page.getByRole('button', { name: game.title }).first().click()
  const panel = page.getByRole('dialog', { name: game.title })
  const latest = panel.getByRole('region', { name: 'Achievements' })
  const other = latest.getByRole('button').nth(1)
  const name = (await other.getAttribute('aria-label'))!
  await expect(latest.getByText(name, { exact: true })).toHaveCount(0)
  await other.focus()
  await expect(latest.getByText(name, { exact: true })).toBeVisible()
  const { unlocked, achievements } = game.activity!
  await panel.getByRole('link', { name: `${unlocked} of ${achievements} achievements` }).click()
  await expect(page.locator('#achievements-title')).toBeInViewport()

  const section = page.locator('#achievements')
  // Pictures first, with a longer grid on request, and the short one again.
  const pieces = section.locator('.achievement-piece')
  await expect(pieces).toHaveCount(12)
  await section.getByRole('button', { name: 'Show more' }).click()
  await expect(pieces).toHaveCount(24)
  await section.getByRole('button', { name: 'Show less' }).click()
  await expect(pieces).toHaveCount(12)
  await expect(section.getByRole('button', { name: 'Show less' })).toHaveCount(0)
  await section.getByRole('button', { name: 'Show more' }).click()
  // Each of them can be pointed at and is described, also those with something behind them.
  for (const tier of ['unique', 'elite', 'common']) {
    const piece = section.locator(`button[data-tier=${tier}]`).first()
    await piece.hover()
    await expect(piece).toHaveAttribute('aria-pressed', 'true')
    const title = (await piece.getAttribute('aria-label'))!
    await expect(section.getByText(title, { exact: true })).toBeVisible()
  }

  await section.getByRole('button', { name: 'List' }).click()
  await expect(pieces).toHaveCount(0)
  await expect(section.getByRole('listitem')).toHaveCount(8)
  // Every unlocked one comes first; what a hidden one is stays secret.
  await expect(section.getByRole('listitem').first()).toContainText('Unlocked')
  await expect(section.getByRole('listitem').first()).toContainText('1 in 40')
  await expect(section.getByText('3 uniQ')).toBeVisible()
  const rows: string[] = []
  const next = section.getByRole('button', { name: 'Next achievements' })
  for (let first = 1; first <= achievements; first += 8) {
    await expect(section.getByText(`${first}–${Math.min(first + 7, achievements)} of`)).toBeVisible()
    rows.push(...(await section.getByRole('listitem').allInnerTexts()))
    if (first + 8 <= achievements) await next.click()
  }
  await expect(next).toBeDisabled()
  expect(rows).toHaveLength(achievements)
  // Then those that are probably next, and hidden ones at the end.
  const locked = rows.slice(unlocked)
  expect(locked.every((row) => row.includes('Locked'))).toBe(true)
  const known = locked.filter((row) => !row.includes('Hidden achievement'))
  expect(locked.slice(0, known.length)).toEqual(known)
  expect(known.length).toBeLessThan(locked.length)
  // A click puts how rare one is in words, and another one brings the number back.
  const pill = section.getByRole('button', { name: /players? (has|have) it/ }).first()
  const words = pill.locator('[data-is=words]')
  await expect(words).toHaveCSS('opacity', '0')
  await pill.click()
  await expect(words).toHaveCSS('opacity', '1')
  await pill.click()
  await expect(words).toHaveCSS('opacity', '0')
  // The story of a game in progress comes after what the owner did in it.
  const headings = await page.getByRole('heading', { level: 2 }).allTextContents()
  expect(headings.indexOf('Story')).toBeGreaterThan(headings.indexOf('Achievements'))
})

for (const look of ['wide', 'column', 'letterhead', 'overhang'] as const) {
  test(`a game in progress leads with its figures and achievements, ${look}`, async ({ page, kronoir }) => {
    await kronoir.settings({ layout: { dialog: look } })
    const games = (await kronoir.titles('game')).filter((item) => item.activity)
    const game = games.find((item) => item.activity!.unlocked > 1)!
    const { unlocked, achievements } = game.activity!
    const dialog = page.getByRole('dialog', { name: game.title })
    for (const [width, height] of [
      [1280, 720],
      [860, 700],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/game/progress')
      await page.getByRole('button', { name: game.title }).first().click()
      const link = (label: string | RegExp) => dialog.getByRole('link', { name: label })
      await expect(dialog.getByText(/^Games · /)).toBeInViewport({ ratio: 1 })
      await expect(link(/^Played for [\d,.]+ hours$/)).toBeInViewport({ ratio: 1 })
      await expect(link(`${unlocked} of ${achievements} achievements`)).toBeInViewport({ ratio: 1 })
      await expect(link(/^Last played: /)).toBeInViewport({ ratio: 1 })
      const latest = dialog.getByRole('region', { name: 'Achievements' })
      await expect(latest).toBeInViewport({ ratio: 1 })
      await expect(latest.getByText('Latest unlock')).toBeVisible()
      const progress = latest.getByRole('progressbar', { name: 'Achievements unlocked' })
      await expect(progress).toHaveAttribute('aria-valuenow', String(unlocked))
      await expect(latest.getByText('3 uniQ')).toBeVisible()
      await expect(latest.getByRole('button', { name: '1 in 40 players has it: 2.5%' })).toBeVisible()
      const since = dialog.getByText(/^Playing since /).filter({ visible: true })
      await expect(since).toBeInViewport({ ratio: 1 })
      const area = (await dialog.boundingBox())!
      for (const action of ['Close', 'Finish', 'Stash', 'Drop']) {
        const button = (await dialog.getByRole('button', { name: action }).boundingBox())!
        expect(button.y + button.height, `${action} at ${width}`).toBeLessThan(area.y + area.height)
      }
    }

    // Once it is finished, the review comes below the achievements, and the dialog makes room for it.
    await page.setViewportSize({ width: 1280, height: 800 })
    await dialog.getByRole('button', { name: 'Finish' }).click()
    await dialog.getByRole('button', { name: 'Write a review' }).click()
    await dialog.getByRole('radio', { name: '4 stars' }).check()
    await expect(dialog.getByRole('region', { name: 'Achievements' })).toBeInViewport({ ratio: 1 })
    for (const action of ['Save review', 'Play again']) {
      await expect(dialog.getByRole('button', { name: action })).toBeInViewport({ ratio: 1 })
    }
    await dialog.getByRole('button', { name: 'Save review' }).click()
    await expect(dialog.getByRole('img', { name: '4 out of 5 stars' })).toBeInViewport({ ratio: 1 })
    await dialog.getByRole('button', { name: 'Play again' }).click()
    await expect(dialog.getByRole('region', { name: 'Your review' })).toHaveCount(0)
  })
}

/** One that was played through, with everything unlocked, and one that was dropped. */
async function completedGames(kronoir: Kronoir) {
  const games = (await kronoir.titles('game', 'completed')).filter((item) => item.activity)
  const finished = games.find(
    ({ activity }) => activity!.achievements > 0 && !(activity!.achievements > activity!.unlocked),
  )!
  const dropped = games.find((item) => item.status === 'dropped')!
  return { finished, dropped }
}

for (const ending of ['finished', 'dropped'] as const) {
  test(`a ${ending} game still leads with how it was played`, async ({ page, kronoir }) => {
    // The edges of finished titles shine, which a machine without a graphics card
    // paints so slowly that the dialog would still be on its way when it is measured.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const game = (await completedGames(kronoir))[ending]
    const { unlocked, achievements } = game.activity!
    await page.goto('/game/progress?tab=completed')
    await page.getByRole('button', { name: game.title }).first().click()
    const dialog = page.getByRole('dialog', { name: game.title })
    await expect(dialog.getByRole('link', { name: /Played for/ })).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('region', { name: 'Achievements' })).toBeInViewport({ ratio: 1 })
    await expect(dialog.getByRole('button', { name: 'Write a review' })).toBeInViewport({ ratio: 1 })
    await dialog.getByRole('link', { name: `${unlocked} of ${achievements} achievements` }).click()
    await expect(page.locator('#achievements-title')).toBeInViewport()
    const headings = await page.getByRole('heading', { level: 2 }).allTextContents()
    expect(headings.indexOf('Story')).toBeGreaterThan(headings.indexOf('Achievements'))
  })
}

test('the journey knows how a completed game was played', async ({ page, kronoir }) => {
  const { finished } = await completedGames(kronoir)
  await page.goto('/game/journey')
  await page.getByRole('button', { name: finished.title }).click()
  await expect(page.getByRole('dialog').getByRole('link', { name: /Played for/ })).toBeVisible()
})

test('a game with nothing unlocked shows what is locked', async ({ page, kronoir }) => {
  const games = (await kronoir.titles('game')).filter((item) => item.activity)
  const game = games.find(({ activity }) => activity!.unlocked === 0 && activity!.achievements > 0)!
  await page.goto('/game/progress')
  await page.getByRole('button', { name: game.title }).first().click()
  const locked = page.getByRole('dialog', { name: game.title }).getByRole('region', { name: 'Achievements' })
  await expect(locked.getByText('Up next')).toBeVisible()
  await expect(locked.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
  await locked.getByRole('button').last().focus()
  await expect(locked.getByText('Locked', { exact: true })).toBeVisible()
})

test('a game without achievements shows its days, and in the stash it opens like any other title', async ({
  page,
  kronoir,
}) => {
  const games = await kronoir.titles('game')
  const bare = games.find((item) => item.activity?.achievements === 0)!
  await page.goto('/game/progress')
  await page.getByRole('button', { name: bare.title }).first().click()
  const dialog = page.getByRole('dialog', { name: bare.title })
  await expect(dialog.getByRole('region', { name: 'Play time by day' })).toBeVisible()
  await expect(dialog.getByText(/of 0|achievements/i)).toHaveCount(0)
  // A dialog keeps its look until it is opened again.
  await dialog.getByRole('button', { name: 'Stash' }).click()
  await expect(dialog.getByRole('button', { name: 'Resume' })).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Play time by day' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('link', { name: /^Stash/ }).click()
  await page.getByRole('button', { name: `Take out ${bare.title}` }).click()
  // A case that is still coming out of its box does not open.
  const rising = () =>
    page
      .locator('.box[data-open="true"] .box-rise')
      .evaluate((rise) =>
        rise.getAnimations().some((animation) => (animation as CSSAnimation).animationName === 'case-rises'),
      )
  await expect.poll(rising).toBe(false)
  await page.getByRole('button', { name: `Open ${bare.title}` }).click()
  await expect(dialog.getByRole('button', { name: 'Resume' })).toBeVisible()
  await expect(dialog.getByRole('region', { name: 'Play time by day' })).toHaveCount(0)
})

test('the play history is a chart, a calendar and a table', async ({ page, kronoir }) => {
  const game = (await kronoir.titles('game')).find((item) => item.activity)!
  await page.goto(`/game/${game.id}`)
  const section = page.locator('#play-history')
  // On the first day of a year, there is nothing to step back to.
  await section.getByRole('combobox', { name: 'Year' }).click()
  await page.getByRole('option', { name: String(new Date().getFullYear() - 1) }).click()
  const chart = section.getByRole('slider', { name: 'Play time by day' })
  await chart.focus()
  const latest = await chart.getAttribute('aria-valuetext')
  await page.keyboard.press('ArrowLeft')
  await expect(chart).not.toHaveAttribute('aria-valuetext', latest!)
  await section.getByRole('button', { name: 'Calendar' }).click()
  await expect(chart).toBeVisible()
  await section.getByRole('button', { name: 'Table' }).click()
  await expect(section.getByRole('row').nth(1)).toContainText(/session|\d/)
})

test('details that could not be read are named and asked for again', async ({ page, kronoir }) => {
  const film = {
    id: 779,
    title: 'Low Water',
    release_date: '2031-03-21',
    genre_ids: [18],
    original_language: 'en',
  }
  kronoir.providers.answer('/tmdb/discover/movie', { body: { total_pages: 1, results: [film] } })
  kronoir.providers.answer('/tmdb/movie/779', { status: 403 })
  await page.goto('/movie/timeline/2031/3')
  await page.getByRole('button', { name: 'Low Water', exact: true }).click()
  await page.getByRole('link', { name: 'Open the full page' }).click()
  await expect(page.getByText('TMDB did not answer, so only the basics are here.')).toBeVisible()
  kronoir.providers.answer('/tmdb/movie/779', { body: { ...film, overview: 'It rises.', genres: [] } })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('It rises.')).toBeVisible()
  await expect(page.getByText('Updated just now.')).toBeVisible()
})

test('a title nobody has opened yet is fetched, and an unknown one explained', async ({ page, kronoir }) => {
  expectConsole('404')
  kronoir.providers.answer('/tmdb/movie/777', {
    body: {
      id: 777,
      title: 'Arrival of the Tide',
      release_date: '2027-05-01',
      overview: 'It rises.',
      genres: [],
    },
  })
  await page.goto('/movie/777')
  await expect(page.getByRole('heading', { name: 'Arrival of the Tide' })).toBeVisible()
  await page.goto('/movie/778')
  await expect(page.getByRole('alert')).toContainText('This title could not be loaded')
})

test('a game on Steam gets another cover, and its best one back', async ({ page, kronoir }) => {
  const game = await steamGame(kronoir)
  offerCovers(kronoir, game.appId)
  await page.goto('/game/progress')
  const card = page.locator('article').filter({ has: page.getByRole('button', { name: game.title }) })
  await card.getByRole('button', { name: game.title }).first().click()
  const dialog = page.getByRole('dialog', { name: game.title })
  // The first button has the focus, and that is not the one on the cover.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused()
  const change = dialog.getByRole('button', { name: 'Change the cover' })
  await expect(change).toHaveCSS('opacity', '0')
  await dialog.locator('.packing').hover()
  await expect(change).toHaveCSS('opacity', '1')
  await change.click()

  const second = page.getByRole('button', { name: 'Cover by Otto' })
  await second.click()
  await expect(second).toHaveAttribute('aria-pressed', 'true')
  const cover = dialog.locator('.packing-cover img')
  await expect(cover).toHaveAttribute('src', '/api/covers/pictures/12')
  // The first time it closes the covers, and then the dialog.
  await page.keyboard.press('Escape')
  await expect(second).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(card.locator('img[src="/api/covers/pictures/12"]').first()).toBeVisible()

  await page.goto(`/game/${game.id}`)
  await page.getByRole('button', { name: 'Change the cover' }).click()
  await page.getByRole('button', { name: 'Use the best one' }).click()
  await expect(page.locator('.packing-cover img')).toHaveAttribute('src', '/api/covers/pictures/11')
  await expect(page.getByRole('button', { name: 'Use the best one' })).toHaveCount(0)
})
