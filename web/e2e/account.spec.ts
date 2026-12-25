import { account, expect, expectConsole, menu, test } from './test'

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('only the right password opens the app', async ({ page }) => {
    expectConsole('400')
    await page.goto('/anime/progress')
    await page.getByLabel('Name').fill(account.username)
    await page.getByLabel('Password').fill('not the password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText('password')
    await page.getByLabel('Password').fill(account.password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    // The page that was asked for, not a fixed first page.
    await expect(page.getByRole('link', { name: 'Watching' })).toBeVisible()
    expect(page.url()).toContain('/anime/progress')
  })
})

test('signing out ends the session in every tab', async ({ page, context }) => {
  expectConsole('401')
  const other = await context.newPage()
  await other.goto('/')
  await page.goto('/settings/account')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await (await menu(other)).getByRole('link', { name: 'TV' }).click()
  await expect(other.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

test('a new password signs out the other devices', async ({ page, kronoir, playwright }) => {
  expectConsole('400')
  const phone = await playwright.request.newContext({ baseURL: kronoir.url })
  await phone.post('/api/login', { data: account })
  await page.goto('/settings/account')
  const devices = page.getByRole('listitem').filter({ hasText: 'signed in' })
  await expect(devices).toHaveCount(2)

  await page.getByLabel('Current password').fill('wrong password')
  await page.getByLabel('New password').fill('a longer passphrase')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('Current password').fill(account.password)
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByText('The password is changed')).toBeVisible()
  await expect(devices).toHaveCount(1)
  expect((await phone.get('/api/settings')).status()).toBe(401)
  await phone.dispose()
})

test('a token is shown once, works and can be revoked', async ({ page, kronoir, playwright }) => {
  await page.goto('/settings/connections')
  await expect(page.getByText(kronoir.url)).toBeVisible()
  await page.getByLabel('Name').fill('Gaming PC')
  await page.getByRole('button', { name: 'Create token' }).click()
  const secret = await page.getByRole('status').getByRole('code').innerText()
  const krotrek = await playwright.request.newContext({
    baseURL: kronoir.url,
    extraHTTPHeaders: { authorization: `Bearer ${secret}` },
  })
  const probe = () => krotrek.post('/api/v1/assets/missing', { data: { hashes: [] } })
  expect((await probe()).status()).toBe(200)

  await page.reload()
  const token = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Gaming PC' })
  await expect(token).toContainText('last used just now')
  await expect(page.getByText(secret)).toHaveCount(0)
  await token.getByRole('button', { name: 'Revoke' }).click()
  await token.getByRole('button', { name: 'Revoke' }).click()
  await expect(token).toHaveCount(0)
  expect((await probe()).status()).toBe(401)
  await krotrek.dispose()
})
