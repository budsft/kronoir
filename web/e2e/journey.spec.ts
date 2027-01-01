import type { JourneyItem } from '../src/api/types'
import { expect, test } from './test'

test('the journey starts at now and moves by step, drag and strip', async ({ page, kronoir }) => {
  const items = await kronoir.get<JourneyItem[]>('/journey/anime')
  await page.goto('/anime/journey')
  const line = page.getByRole('region', { name: 'Your Anime journey' })
  const left = () => line.evaluate((element) => element.scrollLeft)
  await expect(page.getByText(`${items.length} titles`)).toBeVisible()
  const month = page.getByRole('heading', { level: 1 })
  const current = await month.innerText()
  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(month).not.toHaveText(current)
  await page.getByRole('button', { name: 'Today' }).click()
  await expect(month).toHaveText(current)

  // It is still on its way back to today.
  const isMoving = async () => {
    const at = await left()
    await page.waitForTimeout(150)
    return at === 0 || (await left()) !== at
  }
  await expect.poll(isMoving).toBe(false)
  const before = await left()
  const area = (await line.boundingBox())!
  await page.mouse.move(area.x + 300, area.y + 20)
  await page.mouse.down()
  await page.mouse.move(area.x + 700, area.y + 24, { steps: 8 })
  await page.mouse.up()
  await expect.poll(left).toBeLessThan(before - 300)
  // Dragging over a cover does not open it.
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a shelf without finished titles points to what is in progress', async ({ page, kronoir }) => {
  for (const item of await kronoir.get<JourneyItem[]>('/journey/tv')) {
    await kronoir.track('tv', item.id, item.status, 'planned')
  }
  await page.goto('/tv/journey')
  await page.getByRole('link', { name: 'See what is in progress' }).click()
  await expect(page).toHaveURL(/\/tv\/progress$/)
})
