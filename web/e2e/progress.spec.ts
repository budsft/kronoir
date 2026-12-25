import type { Locator, Page } from '@playwright/test'
import { expect, expectConsole, test } from './test'

const views = (layout: string, media = 'anime') => ({
  shelves: { [media]: { progress: { views: { current: layout } } } },
})
/** Presses the middle of what is seen. Playwright aims beside turned faces. */
async function press(page: Page, face: Locator) {
  const [x, y] = await face.evaluate((element) => {
    const area = element.getBoundingClientRect()
    return [area.x + area.width / 2, area.y + area.height / 2]
  })
  await page.mouse.click(x!, y!)
}
/** Until the case has come all the way out of its box. */
const settled = (page: Page) => page.waitForTimeout(1600)

const box = (page: Page, title: string) => page.locator('.box').filter({ hasText: title }).first()

test('every list keeps its own view, on every device', async ({ page, browser, kronoir }) => {
  await page.goto('/anime/progress')
  const view = page.getByRole('group', { name: 'View' })
  await view.getByRole('button', { name: 'Glass3D' }).click()
  await expect(page.locator('.glass').first()).toBeVisible()
  await page.getByRole('link', { name: /^Stash/ }).click()
  await view.getByRole('button', { name: 'Posters' }).click()
  await expect(view.getByRole('button', { name: 'Posters' })).toHaveAttribute('aria-pressed', 'true')

  const phone = await browser.newContext({
    baseURL: kronoir.url,
    storageState: await kronoir.api.storageState(),
  })
  const other = await phone.newPage()
  await other.goto('/anime/progress')
  await expect(other.locator('.glass').first()).toBeVisible()
  await other.goto('/anime/progress?tab=stash')
  await expect(other.locator('.glass')).toHaveCount(0)
  // A change shows up on the other device by itself.
  await page.getByRole('link', { name: 'Watching' }).click()
  await other.goto('/anime/progress')
  await view.getByRole('button', { name: 'Compact' }).click()
  await expect(other.locator('.glass')).toHaveCount(0)
  await phone.close()
})

test('a view that cannot be saved is taken back', async ({ page }) => {
  expectConsole('500')
  await page.goto('/tv/progress')
  await page.route('**/api/settings', (route) =>
    route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  )
  await page.getByRole('button', { name: 'Glass3D' }).click()
  await expect(page.getByText(/status 500/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Compact' })).toHaveAttribute('aria-pressed', 'true')
})

test('boxes open by pointing and pressing, and close when attention moves on', async ({ page, kronoir }) => {
  await kronoir.settings(views('boxes'))
  const [first, second] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const one = box(page, first!.title)
  await one.locator('.box-place').hover({ force: true })
  await expect(one).toHaveAttribute('data-state', 'ajar')
  await one.getByRole('button', { name: `Take out ${first!.title}` }).click()
  await expect(one).toHaveAttribute('data-state', 'open')

  const two = box(page, second!.title)
  await two.getByRole('button', { name: `Take out ${second!.title}` }).click()
  await expect(one).toHaveAttribute('data-state', 'closed')
  await expect(two).toHaveAttribute('data-state', 'open')
  await settled(page)
  await press(page, two.getByRole('button', { name: `Open ${second!.title}` }))
  await expect(page.getByRole('dialog', { name: second!.title })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.mouse.click(700, 20)
  await expect(two).toHaveAttribute('data-state', 'closed')
})

test('the keyboard opens a box in every mode and gets the focus back', async ({ page, kronoir }) => {
  await kronoir.settings({ ...views('boxes'), layout: { boxes: { opening: 'drag' } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const opener = page.getByRole('button', { name: `Take out ${title!.title}` }).first()
  await opener.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: `Open ${title!.title}` }).first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
})

test('boxes that are pulled out ignore a press', async ({ page, kronoir }) => {
  await kronoir.settings({ ...views('boxes'), layout: { boxes: { opening: 'drag' } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const one = box(page, title!.title)
  const opener = one.getByRole('button', { name: `Take out ${title!.title}` })
  await opener.click()
  await expect(one).toHaveAttribute('data-state', 'closed')

  const start = (await opener.boundingBox())!
  const [x, y] = [start.x + start.width / 2, start.y + start.height / 2]
  const pull = async (by: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - by, y + by, { steps: 8 })
    await page.mouse.up()
  }
  await pull(30)
  await expect(one).toHaveAttribute('data-state', 'closed')
  await pull(260)
  await expect(one).toHaveAttribute('data-state', 'open')
})

test('a case that is turned by dragging does not open the title', async ({ page, kronoir }) => {
  await kronoir.settings({ ...views('boxes'), layout: { boxes: { opening: 'click', draggable: true } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  await page
    .getByRole('button', { name: `Take out ${title!.title}` })
    .first()
    .click()
  const disc = page.getByRole('button', { name: `Open ${title!.title}` }).first()
  await settled(page)
  const area = (await disc.boundingBox())!
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await page.mouse.down()
  await page.mouse.move(area.x + area.width / 2 + 60, area.y + area.height / 2 + 10, { steps: 6 })
  await page.mouse.up()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await press(page, disc)
  await expect(page.getByRole('dialog', { name: title!.title })).toBeVisible()
})

test('boxes stay inside the page on every shelf', async ({ page, kronoir }) => {
  for (const shelfVersion of ['a', 'b']) {
    await kronoir.settings({
      ...views('boxes'),
      layout: { boxes: { opening: 'click', shelving: true, shelfVersion } },
    })
    await page.goto('/anime/progress')
    const openers = page.getByRole('button', { name: /^Take out/ })
    await openers.first().waitFor()
    for (const opener of (await openers.all()).slice(0, 5)) {
      await opener.click()
      await page.waitForTimeout(450)
      const [left, right] = await page
        .locator('.box[data-state="open"] .box-case-front')
        .evaluate((element) => {
          const area = element.getBoundingClientRect()
          return [area.left, innerWidth - area.right]
        })
      expect(Math.min(left!, right!)).toBeGreaterThan(0)
      await page.keyboard.press('Escape')
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    )
  }
})

test('glass blocks keep still when motion is reduced', async ({ page, kronoir }) => {
  await kronoir.settings(views('glass'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/anime/progress')
  const block = page.locator('.glass-block').first()
  const pose = () => block.evaluate((element) => getComputedStyle(element).transform)
  const before = await pose()
  await page
    .locator('.glass')
    .first()
    .hover({ position: { x: 20, y: 30 } })
  expect(await pose()).toBe(before)
})

test('mixed glass gives every title one treatment and keeps it', async ({ page, kronoir }) => {
  await kronoir.settings({ ...views('glass'), layout: { glass: { randomTreatment: true } } })
  const read = () =>
    page
      .locator('.glass')
      .evaluateAll((all) => all.map((element) => (element as HTMLElement).dataset.treatment))
  await page.goto('/anime/progress')
  await expect(page.locator('.glass').first()).toBeVisible()
  const first = await read()
  expect(new Set(first).size).toBeGreaterThan(1)
  await page.reload()
  await expect(page.locator('.glass').first()).toBeVisible()
  expect(await read()).toEqual(first)
})

test('anime on the air stand apart in every view', async ({ page, kronoir }) => {
  for (const layout of ['compact', 'poster', 'glass']) {
    await kronoir.settings(views(layout))
    await page.goto('/anime/progress')
    await expect(page.getByRole('heading', { name: 'On the air' })).toBeVisible()
  }
})

test('covers are as large as chosen, for every shelf or for one', async ({ page, kronoir }) => {
  const width = async (path: string) => {
    await page.goto(path)
    const cover = page.locator('article').first()
    await expect(cover).toBeVisible()
    return (await cover.boundingBox())!.width
  }
  await kronoir.settings({ ...views('poster'), layout: { sizes: { progress: 's' } } })
  const small = await width('/anime/progress')
  const timeline = await width('/anime/timeline')
  await kronoir.settings({ shelves: { anime: { sizes: { progress: 'xl' } } } })
  expect(await width('/anime/progress')).toBeGreaterThan(small * 1.6)
  // Only where it was chosen.
  expect(await width('/anime/timeline')).toBe(timeline)
  await kronoir.settings({ layout: { sizes: { timeline: 'l' } } })
  expect(await width('/anime/timeline')).toBeGreaterThan(timeline)
})

test('a list says how many titles its limit leaves out', async ({ page, kronoir }) => {
  await kronoir.settings({ shelves: { game: { progress: { limits: { completed: 2 } } } } })
  await page.goto('/game/progress?tab=completed')
  await expect(page.getByText(/\d+ more titles? (is|are) left out/)).toBeVisible()
  await page.getByRole('link', { name: 'Change the limit' }).click()
  await expect(page.getByRole('heading', { name: 'Games settings' })).toBeVisible()
})
