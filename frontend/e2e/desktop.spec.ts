import { expect, test } from '@playwright/test'
import { mockApi } from './mock-api'

test('fields keep their normal size with a mouse', async ({ page }) => {
  await mockApi(page)
  await page.goto('/login')
  await expect(page.getByLabel('Email')).toHaveCSS('font-size', '14px')
  await expect(page.getByLabel('Password', { exact: true })).toHaveCSS('font-size', '14px')
})

test('closing a bank hides its accounts again', async ({ page }) => {
  await mockApi(page)
  await page.goto('/banks')
  const toggle = page.locator('main button[aria-expanded]').first()
  const account = page.getByRole('link', { name: '360 Checking' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(account).toBeHidden()
  await toggle.click()
  await expect(account).toBeVisible()
  await toggle.click()
  await expect(account).toBeHidden()
})
