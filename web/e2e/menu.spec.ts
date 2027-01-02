import { expect, menu, test } from './test'

test('the menu unrolls and rolls up again', async ({ page }) => {
  await page.goto('/')
  const knob = page.getByRole('button', { name: 'Menu' })
  const closed = (await knob.boundingBox())!
  const places = (await menu(page)).getByRole('link')
  await expect(places).toHaveText(['Today', 'Anime', 'TV', 'Movies', 'Games', 'Settings'])
  await expect(places.first()).toHaveAttribute('aria-current', 'page')
  // The logo travels down with the end of the ribbon.
  await expect.poll(async () => (await knob.boundingBox())!.y).toBeGreaterThan(closed.y + 250)
  await page.keyboard.press('Escape')
  await expect(knob).toHaveAttribute('aria-expanded', 'false')
  await expect(knob).toBeFocused()

  await knob.click()
  await page.mouse.click(900, 30)
  await expect(knob).toHaveAttribute('aria-expanded', 'false')
  await (await menu(page)).getByRole('link', { name: 'Games' }).click()
  await expect(page).toHaveURL(/\/game\/progress$/)
  await expect(knob).toHaveAttribute('aria-expanded', 'false')
})

test('a second press on the logo does not land on the first place', async ({ page }) => {
  await page.goto('/anime/progress')
  await page.getByRole('button', { name: 'Menu' }).dblclick()
  await expect(page).toHaveURL(/\/anime\/progress$/)
})

test('pointing at the logo shows the views of a shelf', async ({ page }) => {
  await page.goto('/anime/progress')
  const views = page.getByRole('navigation', { name: 'Anime' })
  const opacity = () => views.evaluate((element) => Number(getComputedStyle(element).opacity))
  expect(await opacity()).toBe(0)
  await page.getByRole('button', { name: 'Menu' }).hover()
  await expect.poll(opacity).toBe(1)
  await views.getByRole('link', { name: 'Journey' }).click()
  await expect(page).toHaveURL(/\/anime\/journey$/)
  await page.mouse.move(700, 500)
  await expect.poll(opacity).toBe(0)

  // Every shelf opens at its progress, whatever view this one was in.
  const places = await menu(page)
  await expect(places.getByRole('link', { name: 'Anime' })).toHaveAttribute('aria-current', 'page')
  await places.getByRole('link', { name: 'TV' }).click()
  await expect(page).toHaveURL(/\/tv\/progress$/)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Journey' })).toHaveCount(0)
})

test('the keyboard reaches the views and every place', async ({ page }) => {
  await page.goto('/anime/progress')
  const knob = page.getByRole('button', { name: 'Menu' })
  await knob.focus()
  await page.keyboard.press('Shift')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Progress', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/anime\/timeline/)

  await knob.focus()
  await page.keyboard.press('Enter')
  const places = page.getByRole('navigation', { name: 'Main' })
  await expect(places.getByRole('link', { name: 'Anime' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(places.getByRole('link', { name: 'TV' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/tv\/progress$/)
})
