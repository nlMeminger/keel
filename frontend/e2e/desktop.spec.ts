import { expect, test } from '@playwright/test'
import { mockApi } from './mock-api'

test('fields keep their normal size with a mouse', async ({ page }) => {
  await mockApi(page)
  await page.goto('/login')
  await expect(page.getByLabel('Email')).toHaveCSS('font-size', '14px')
  await expect(page.getByLabel('Password', { exact: true })).toHaveCSS('font-size', '14px')
})
