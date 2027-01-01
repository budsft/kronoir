import type { Locator, Page } from '@playwright/test'
import type { ProgressPage, Settings } from '../src/api/types'
import { expect, expectConsole, test } from './test'

const views = (layout: string, media = 'anime') => ({
  shelves: { [media]: { progress: { views: { current: layout } } } },
})
/** The middle of what is seen. Playwright aims beside turned faces. */
const middle = (face: Locator) =>
  face.evaluate((element) => {
    const area = element.getBoundingClientRect()
    return [area.x + area.width / 2, area.y + area.height / 2] as const
  })
const press = async (page: Page, face: Locator) => page.mouse.click(...(await middle(face)))
/** Until the case has come all the way out of its box. */
const settled = (page: Page) => page.waitForTimeout(1700)

const box = (page: Page, title: string) => page.locator('.box').filter({ hasText: title }).first()
const front = (one: Locator) => one.locator('.box-front')
const isOpen = (one: Locator, open = true) => expect(one).toHaveAttribute('data-open', String(open))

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

test('a list that is opened again shows its own titles', async ({ page, kronoir }) => {
  const names = {
    Watching: (await kronoir.titles('anime')).map((item) => item.title),
    Completed: (await kronoir.titles('anime', 'completed')).map((item) => item.title),
  }
  await page.goto('/anime/progress')
  for (const tab of ['Watching', 'Completed', 'Watching', 'Completed'] as const) {
    await page.getByRole('link', { name: new RegExp(`^${tab}`) }).click()
    await expect(page.locator('article h3')).toHaveText(names[tab])
  }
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
  await page.mouse.move(...(await middle(front(one))))
  await expect(one).toHaveAttribute('data-ajar', 'true')
  await isOpen(one, false)
  await press(page, front(one))
  await isOpen(one)

  const two = box(page, second!.title)
  await two.getByRole('button', { name: `Take out ${second!.title}` }).focus()
  await page.keyboard.press('Enter')
  await isOpen(one, false)
  await isOpen(two)
  await settled(page)
  await press(page, two.getByRole('button', { name: `Open ${second!.title}` }))
  await expect(page.getByRole('dialog', { name: second!.title })).toBeVisible()
  // The case goes back into its box once the title is closed.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await isOpen(two, false)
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
  await press(page, front(one))
  await isOpen(one, false)

  const [x, y] = await middle(front(one))
  const pull = async (by: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - by, y + by, { steps: 8 })
    await page.mouse.up()
  }
  await pull(20)
  await isOpen(one, false)
  await pull(260)
  await isOpen(one)
})

test('a case that is turned by dragging does not open the title', async ({ page, kronoir }) => {
  await kronoir.settings({ ...views('boxes'), layout: { boxes: { opening: 'click', draggable: true } } })
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  await press(page, front(box(page, title!.title)))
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
  // Four boxes open one after the other, drawn without a graphics card.
  test.slow()
  for (const shelfVersion of ['a', 'b']) {
    await kronoir.settings({
      ...views('boxes'),
      layout: { boxes: { opening: 'click', shelving: true, shelfVersion } },
    })
    await page.goto('/anime/progress')
    const boxes = page.locator('.box')
    await boxes.first().waitFor()
    // The first and the last of a row are the ones that could leave the window.
    for (const one of [boxes.first(), page.locator('[data-last] .box').first()]) {
      await press(page, front(one))
      await settled(page)
      const [left, right] = await one.locator('.case-front').evaluate((element) => {
        const area = element.getBoundingClientRect()
        return [area.left, innerWidth - area.right]
      })
      expect(Math.min(left!, right!)).toBeGreaterThan(0)
      await page.keyboard.press('Escape')
      await settled(page)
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

test('anime on the air stand apart, but every box is on the same shelves', async ({ page, kronoir }) => {
  for (const layout of ['compact', 'poster', 'glass']) {
    await kronoir.settings(views(layout))
    await page.goto('/anime/progress')
    await expect(page.getByRole('heading', { name: 'On the air' })).toBeVisible()
  }
  await kronoir.settings(views('boxes'))
  await page.goto('/anime/progress')
  await expect(page.locator('.box')).toHaveCount((await kronoir.titles('anime')).length)
  await expect(page.locator('.boxes')).toHaveCount(1)
})

test('a poster makes way for its cover, and settles once its title is closed', async ({ page, kronoir }) => {
  await kronoir.settings(views('poster'))
  const [title] = await kronoir.titles('anime')
  await page.goto('/anime/progress')
  const poster = page.locator('.poster').first()
  const words = poster.locator('.poster-words')
  const open = poster.getByRole('button', { name: title!.title, exact: true })
  const dialog = page.getByRole('dialog', { name: title!.title })
  const lit = (is: boolean) => expect(words).toHaveCSS('opacity', is ? '0' : '1')
  await lit(false)
  await expect(poster.locator('.poster-chin')).toBeVisible()
  await poster.hover()
  await lit(true)

  // The pointer and the focus are still there, but the title was just closed.
  await open.click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await lit(false)
  await poster.hover({ position: { x: 40, y: 60 } })
  await lit(true)
  await page.mouse.move(0, 0)
  await lit(false)

  // With the keyboard, the light keeps showing where the focus is.
  await page.keyboard.press('Shift')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(open).toBeFocused()
  await lit(true)
})

test('every view says in words how a title ended, and not only by its looks', async ({ page, kronoir }) => {
  const titles = await kronoir.titles('game', 'completed')
  for (const [layout, card] of Object.entries({
    compact: '.compact',
    poster: '.poster',
    glass: '.glass',
    boxes: '.box',
  })) {
    await kronoir.settings({ shelves: { game: { progress: { views: { completed: layout } } } } })
    await page.goto('/game/progress?tab=completed')
    for (const status of ['finished', 'dropped'] as const) {
      const { title } = titles.find((item) => item.status === status)!
      const word = { finished: 'Finished', dropped: 'Dropped' }[status]
      const one = page.locator(card).filter({ hasText: title }).first()
      await expect(one.getByText(word, { exact: true }).first()).toBeAttached()
    }
  }
})

test('a broken cover is whole in its dialog, and broken again on the page', async ({ page, kronoir }) => {
  const title = (await kronoir.titles('game', 'completed')).find((item) => item.status === 'dropped')!
  for (const [layout, damage] of [
    ['compact', '.ripped'],
    ['poster', '.burnt'],
  ] as const) {
    await kronoir.settings({ shelves: { game: { progress: { views: { completed: layout } } } } })
    await page.goto('/game/progress?tab=completed')
    const broken = page.locator(`.${layout}`).filter({ hasText: title.title }).locator(damage)
    await expect(broken).toHaveCSS('opacity', '1')
    await page.getByRole('button', { name: title.title, exact: true }).click()
    await expect(page.getByRole('dialog', { name: title.title })).toBeVisible()
    await expect(broken).toHaveCSS('opacity', '0')
    await page.keyboard.press('Escape')
    await expect(broken).toHaveCSS('opacity', '1')
  }
})

test('posters tell the play time where it was chosen to be', async ({ page, kronoir }) => {
  await kronoir.settings({ layout: { sizes: { progress: 's' } }, ...views('poster', 'game') })
  const game = (await kronoir.titles('game')).find((title) => title.activity)!
  const hours = Math.floor(game.activity!.playtimeSeconds / 3600)
  const poster = page.locator('.poster').filter({ hasText: game.title })
  const choose = async (look: string) => {
    await page.goto('/settings/views')
    const choice = page.getByRole('group', { name: 'Play time of games' })
    await choice.getByText(look, { exact: true }).click()
    await expect(choice.getByRole('radio', { name: look })).toBeChecked()
    await page.goto('/game/progress')
  }

  // The pill has both facts, and is not wider than a small poster.
  await page.goto('/game/progress')
  const pill = poster.locator('.poster-chin')
  await expect(pill).toContainText(`${hours}h`)
  await expect(poster.locator('.playtime-lens')).toHaveCount(0)
  expect((await pill.boundingBox())!.width).toBeLessThanOrEqual((await poster.boundingBox())!.width)

  await choose('Lens')
  const lens = poster.locator('.playtime-lens')
  await expect(lens).toContainText(`${hours}h`)
  await expect(pill).not.toContainText(`${hours}h`)

  await choose('Under the name')
  await expect(poster.locator('.poster-words')).toContainText(`${hours} hours`)
  await expect(lens).toHaveCount(0)
  await expect(pill).not.toContainText(`${hours}h`)
})

test('a compact card opens to all of its cover, and can be used there', async ({ page, kronoir }) => {
  await kronoir.settings(views('compact'))
  await page.goto('/anime/progress')
  const cards = page.locator('.compact')
  /** How much of its cover a card hides, and how far it stands from the edges it must keep to. */
  const measure = (card: Locator) =>
    card.evaluate((element) => {
      const view = element.querySelector('.compact-view')!.getBoundingClientRect()
      const art = element.querySelector('.compact-art')!.getBoundingClientRect()
      const row = document.querySelector('main header')!.getBoundingClientRect()
      return {
        hidden: Math.round(view.top - art.top + art.bottom - view.bottom),
        // A card that is looked at rises by four pixels.
        above: view.top + 4 - Math.max(0, row.bottom),
        below: window.innerHeight - view.bottom,
      }
    })
  for (const card of [cards.first(), cards.last()]) {
    await card.scrollIntoViewIfNeeded()
    await page.mouse.move(0, 0)
    expect((await measure(card)).hidden).toBeGreaterThan(50)
    const { x, y, width, height } = (await card.boundingBox())!
    await page.mouse.move(x + width / 2, y + height / 2)
    await expect.poll(async () => (await measure(card)).hidden).toBe(0)
    const { above, below } = await measure(card)
    expect(above).toBeGreaterThanOrEqual(0)
    expect(below).toBeGreaterThanOrEqual(0)
  }

  // The pointer goes to a part that was not there before, and the card stays open.
  const card = cards.first()
  await page.evaluate(() => window.scrollTo(0, 0))
  const { x, y, width, height } = (await card.boundingBox())!
  await page.mouse.move(x + width / 2, y + height / 2)
  await expect.poll(async () => (await measure(card)).hidden).toBe(0)
  await page.mouse.move(x + width / 2, y + height * 1.4, { steps: 5 })
  await page.waitForTimeout(400)
  expect((await measure(card)).hidden).toBe(0)
  await page.mouse.down()
  await page.mouse.up()
  const [title] = await kronoir.titles('anime')
  const dialog = page.getByRole('dialog', { name: title!.title })
  await expect(dialog).toBeVisible()

  // What comes to lie under the pointer once the title is closed does not open by itself.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(page.locator('.compact[data-open]')).toHaveCount(0)
})

test('a compact card stays closed if its cover shall only follow the pointer', async ({ page, kronoir }) => {
  await kronoir.settings(views('compact'))
  await page.goto('/settings/views')
  await page.getByRole('group', { name: 'Pointing at a card' }).getByText('Soft follow').click()
  await expect.poll(async () => (await kronoir.get<Settings>('/settings')).layout.compact).toBe('follow')
  await page.goto('/anime/progress')
  const card = page.locator('.compact').first()
  const { x, y, width, height } = (await card.boundingBox())!
  const cover = () => card.locator('.compact-art').evaluate((element) => element.getBoundingClientRect().top)
  const rest = await cover()
  await page.mouse.move(x + width / 2, y + height - 2)
  await expect.poll(cover).toBeLessThan(rest - 8)
  await page.waitForTimeout(400)
  expect((await card.locator('.compact-view').boundingBox())!.height).toBeCloseTo(height, 0)
  // Not further than a little.
  expect(await cover()).toBeGreaterThan(rest - height / 5)
})

test('the dialog unfolds from the part of a cover that a compact card shows', async ({ page, kronoir }) => {
  await kronoir.settings(views('compact'))
  const [title] = await kronoir.titles('anime')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/anime/progress')
  const card = page.locator('.compact').first()
  await card.getByRole('button', { name: title!.title, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: title!.title })
  await expect(dialog).toBeVisible()
  const start = await dialog.evaluate((element: HTMLElement) => {
    const read = (name: string) => element.style.getPropertyValue(name).split(' ').map(parseFloat)
    const [scale] = read('--from-scale')
    const [top, right, bottom, left] = read('--fold')
    const [x, y] = [read('--from-x')[0]!, read('--from-y')[0]!]
    return {
      x: element.offsetLeft + x + left! * scale!,
      y: element.offsetTop + y + top! * scale!,
      width: (element.offsetWidth - left! - right!) * scale!,
      height: (element.offsetHeight - top! - bottom!) * scale!,
    }
  })
  const seen = (await card.locator('.compact-body').boundingBox())!
  for (const side of ['x', 'y', 'width', 'height'] as const) {
    expect(Math.abs(start[side] - seen[side]), side).toBeLessThan(1)
  }
})

test('a title on the air today has a light in every view', async ({ page, kronoir }) => {
  const [title] = await kronoir.titles('anime')
  await page.route('**/api/progress/anime?**', async (route) => {
    const response = await route.fetch()
    const list = (await response.json()) as ProgressPage
    for (const item of list.airing.items) item.airsToday = item.id === title!.id
    await route.fulfill({ response, json: list })
  })
  for (const [layout, card] of [
    ['compact', 'article'],
    ['poster', '.poster'],
    ['glass', '.glass'],
    ['boxes', '.box'],
  ] as const) {
    await kronoir.settings(views(layout))
    await page.goto('/anime/progress')
    const lights = page.locator(card).filter({ has: page.locator('.on-air') })
    await expect(lights).toHaveCount(1)
    await expect(lights).toContainText(title!.title)
    await expect(lights.locator('.on-air').last()).toBeVisible()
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

test('glass fills its card at every size and never runs into the next', async ({ page, kronoir }) => {
  const shares: number[] = []
  for (const size of ['s', 'xl']) {
    await kronoir.settings({ ...views('glass'), layout: { sizes: { progress: size } } })
    await page.goto('/anime/progress')
    const card = page.locator('.glass').first()
    await expect(card).toBeVisible()
    const { outer, layers } = await card.evaluate((element) => {
      const box = (of: Element) => {
        const { left, right, top, bottom } = of.getBoundingClientRect()
        return { left, right, top, bottom }
      }
      return { outer: box(element), layers: [...element.querySelectorAll('.glass-edge')].map(box) }
    })
    // The rounded corners of a layer are inside its box, so a little is left over.
    const spare = (outer.right - outer.left) * 0.03
    const left = Math.min(...layers.map((layer) => layer.left))
    const right = Math.max(...layers.map((layer) => layer.right))
    expect(left).toBeGreaterThan(outer.left - spare)
    expect(right).toBeLessThan(outer.right + spare)
    expect(Math.min(...layers.map((layer) => layer.top))).toBeGreaterThan(outer.top - spare)
    expect(Math.max(...layers.map((layer) => layer.bottom))).toBeLessThan(outer.bottom + spare)
    shares.push((right - left) / (outer.right - outer.left))
  }
  expect(shares[1]).toBeCloseTo(shares[0]!, 2)
})

test('a list says how many titles its limit leaves out', async ({ page, kronoir }) => {
  await kronoir.settings({ shelves: { game: { progress: { limits: { completed: 2 } } } } })
  await page.goto('/game/progress?tab=completed')
  await expect(page.getByText(/\d+ more titles? (is|are) left out/)).toBeVisible()
  await page.getByRole('link', { name: 'Change the limit' }).click()
  await expect(page.getByRole('heading', { name: 'Games settings' })).toBeVisible()
})

test('a cover that was refused is asked for again, in every view', async ({ page, kronoir }) => {
  // Each of the four views waits for a moment before it asks again.
  test.slow()
  // The browser tells about each refusal.
  expectConsole('503')
  const picture = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
  // Covers are on another server in real life, which here refuses each the first time.
  const asked = new Set<string>()
  await page.route('**/api/progress/movie?*', async (route) => {
    const response = await route.fetch()
    const list = (await response.json()) as ProgressPage
    for (const item of list.main.items) item.imageUrl = `https://covers.test/${item.id}.png`
    await route.fulfill({ response, json: list })
  })
  await page.route('https://covers.test/**', async (route) => {
    const again = asked.has(route.request().url())
    asked.add(route.request().url())
    await route.fulfill(again ? { contentType: 'image/png', body: picture } : { status: 503 })
  })
  const loaded = () =>
    page
      .locator('article img')
      .evaluateAll(
        (images) =>
          images.length > 0 && images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
      )
  for (const view of ['poster', 'compact', 'glass', 'boxes'] as const) {
    asked.clear()
    await kronoir.settings({
      shelves: { movie: { progress: { views: { current: view }, limits: { current: 2 } } } },
    })
    await page.goto('/movie/progress')
    await expect(page.locator('article').first()).toBeVisible()
    await expect.poll(loaded, { message: view }).toBe(true)
    expect(asked.size, view).toBeGreaterThan(0)
  }
})
