import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { LONG_NAME, mockApi } from './mock-api'
import { expectNoOverflow } from './overflow'

interface PageCase {
  /** Route pattern exactly as App.tsx declares it. */
  route: string
  /** URL to open, when the pattern has a parameter. */
  url?: string
  /** The page's h1, so a redirect or an error page can't pass for the real one. */
  heading: string | RegExp
  /** Ways the page can change once open: edit mode, dialogs, error messages. Each is run on a
   * freshly loaded page and measured. */
  states?: Record<string, (page: Page) => Promise<void>>
}

/** Clicks every button with this name, such as Edit on each row. Clicking can replace the
 * button, so it always takes the first one left. */
async function clickAll(page: Page, name: string) {
  const buttons = page.getByRole('button', { name, exact: true })
  for (let left = await buttons.count(); left > 0; left--) {
    await buttons.first().click()
    await expect(buttons).toHaveCount(left - 1)
  }
}

/** Opens a dialog from the button with this name. */
async function openDialog(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
}

const dialog = (name: string) => ({ [`${name} dialog`]: (page: Page) => openDialog(page, name) })
const setValue = { 'setting a value': (page: Page) => clickAll(page, 'Set value') }
const editMode = { 'edit mode': (page: Page) => clickAll(page, 'Edit') }
/** Edits the first row's field with this label and saves, which the mocked API refuses. */
const refusedSave = (label: string) => ({
  'refused save': async (page: Page) => {
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click()
    await page.getByLabel(label, { exact: true }).fill('1')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('alert')).toBeVisible()
  },
})

const reconnectFails = async (page: Page) => {
  await page.getByRole('button', { name: 'Reconnect' }).click()
  await expect(page.getByText(/^Could not reconnect/)).toBeVisible()
}

const pages: PageCase[] = [
  {
    route: '/login',
    heading: 'Log in',
    states: {
      'failed login': async (page) => {
        await page.getByLabel('Email or username').fill('someone@example.com')
        await page.getByLabel('Password', { exact: true }).fill('not-a-password')
        await page.getByRole('button', { name: 'Log in' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
      },
    },
  },
  { route: '/register', heading: 'Register' },
  {
    route: '/',
    heading: 'Dashboard',
    states: {
      'customize mode': (page) => page.getByRole('button', { name: 'Customize' }).click(),
      // Every group in turn: the last page in it has to be reachable by scrolling.
      ...Object.fromEntries(
        [
          ['Accounts', 'Assets'],
          ['Transactions', 'Merchants'],
          ['Planning', 'Goals'],
          ['Admin', 'Audit log'],
        ].map(([group, lastPage]) => [
          `navigation menu, ${group} open`,
          async (page: Page) => {
            await page.getByRole('button', { name: 'Navigation menu' }).click()
            await page.getByRole('button', { name: group, exact: true }).click()
            const lastLink = page.getByRole('link', { name: lastPage, exact: true })
            await lastLink.scrollIntoViewIfNeeded()
            await expect(lastLink).toBeInViewport({ ratio: 0.9 })
          },
        ]),
      ),
      'account menu': async (page) => {
        await page.getByRole('button', { name: 'Account menu' }).click()
        await expect(page.getByRole('menu')).toBeVisible()
      },
    },
  },
  {
    route: '/reports',
    heading: 'Reports',
    states: {
      'every section failed to load': async (page) => {
        await page.route('**/api/v1/reports/**', (route) => route.fulfill({ status: 500 }))
        await page.reload()
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(5)
      },
      'custom range with dates the wrong way round': async (page) => {
        await page.getByLabel('Time period').selectOption('custom')
        await page.getByLabel('To', { exact: true }).fill('2020-01-01')
        await expect(page.getByText(/^Pick a start date/)).toBeVisible()
      },
    },
  },
  {
    route: '/banks',
    heading: 'Banks',
    states: {
      'every bank open': async (page) => {
        const closed = page.locator('main button[aria-expanded=false]')
        for (let left = await closed.count(); left > 0; left--) {
          await closed.first().click()
          await expect(closed).toHaveCount(left - 1)
        }
        await expect(page.getByRole('link', { name: LONG_NAME }).last()).toBeVisible()
        await expect(page.getByRole('link', { name: 'Bank details' })).toHaveCount(2)
      },
      ...dialog('Add bank manually'),
      'reconnecting fails': reconnectFails,
    },
  },
  {
    route: '/banks/:bankId',
    url: '/banks/bank',
    heading: /./,
    states: { ...editMode, ...dialog('Review accounts'), 'reconnecting fails': reconnectFails },
  },
  {
    route: '/accounts',
    heading: 'Accounts',
    states: {
      ...editMode,
      ...refusedSave('Account name'),
      ...setValue,
      ...dialog('Add account'),
      // The type with the most fields, plus the extra field for a new bank.
      'Add account dialog, every field': async (page) => {
        await openDialog(page, 'Add account')
        await page.getByLabel('Type').selectOption('mortgage')
        await page.getByLabel('Bank', { exact: true }).selectOption('__new__')
      },
      'refused reactivation': async (page) => {
        await page.getByRole('button', { name: 'Reactivate' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
      },
    },
  },
  {
    route: '/accounts/:accountId',
    url: '/accounts/investment',
    heading: LONG_NAME,
    states: {
      ...setValue,
      ...refusedSave('Account name'),
      'reconnecting fails': reconnectFails,
      'every section failed to load': async (page) => {
        await page.route(/\/api\/v1\/(transactions|banks|accounts\/investment\/)/, (route) =>
          route.fulfill({ status: 500 }),
        )
        await page.reload()
        await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(4, {
          timeout: 12_000,
        })
      },
      'manual account, Add transaction dialog': async (page) => {
        await page.goto('/accounts/manual')
        await expect(page.getByRole('button', { name: 'Add holding' })).toBeVisible()
        await expectNoOverflow(page)
        await openDialog(page, 'Add transaction')
      },
    },
  },
  {
    route: '/assets',
    heading: 'Assets',
    states: { ...editMode, ...refusedSave('Current value'), ...dialog('Add asset') },
  },
  { route: '/budgets', heading: 'Budgets', states: dialog('Add budget') },
  {
    route: '/categories',
    heading: 'Categories',
    states: {
      ...editMode,
      ...dialog('Add category'),
      'category still in use': async (page) => {
        await page.getByRole('button', { name: 'Delete' }).first().click()
        await expect(page.getByRole('alert')).toBeVisible()
      },
    },
  },
  { route: '/category-rules', heading: 'Category rules', states: dialog('Add rule') },
  { route: '/goals', heading: 'Savings goals', states: dialog('Add goal') },
  { route: '/merchants', heading: 'Merchants', states: { ...editMode, ...dialog('Add merchant') } },
  { route: '/notifications', heading: 'Notifications' },
  {
    route: '/recurring-transactions',
    heading: 'Recurring transactions',
    states: dialog('Add recurring transaction'),
  },
  {
    route: '/transactions',
    heading: 'Transactions',
    states: {
      ...dialog('Add transaction'),
      'editing notes': (page) =>
        page
          .getByRole('button', { name: /^Notes:/ })
          .first()
          .click(),
      'picking a category': async (page) => {
        await page.getByRole('combobox', { name: /^Category for/ }).click()
        await expect(page.getByRole('listbox')).toBeVisible()
      },
      'category change refused': async (page) => {
        await page.getByRole('combobox', { name: /^Category for/ }).click()
        await page.getByRole('option', { name: 'Uncategorized' }).click()
        await expect(page.getByText(/^Could not save/)).toBeVisible()
      },
      'adding a transaction refused': async (page) => {
        await openDialog(page, 'Add transaction')
        await page.getByLabel('Account', { exact: true }).selectOption('manual')
        await page.getByLabel(/^Amount/).fill('-1')
        await page.getByLabel('Description', { exact: true }).fill('Lunch')
        await page.getByLabel('Date', { exact: true }).fill('2026-01-31')
        await page.getByRole('button', { name: 'Create transaction' }).click()
        await expect(page.getByText(/^Could not add/)).toBeVisible()
      },
      'adding a transaction with only linked accounts': async (page) => {
        await page.route('**/api/v1/accounts?*', (route) =>
          route.fulfill({
            json: {
              data: [],
              pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 },
            },
          }),
        )
        await page.reload()
        await openDialog(page, 'Add transaction')
        await expect(page.getByText(/^You have no manual accounts/)).toBeVisible()
      },
      'deleting a transaction refused': async (page) => {
        await page.getByRole('button', { name: 'Delete' }).click()
        await expect(page.getByText(/^Could not delete/)).toBeVisible()
      },
      'undoing a transfer refused': async (page) => {
        await page.getByRole('button', { name: 'Undo transfer' }).click()
        await expect(page.getByText(/^Could not undo/)).toBeVisible()
      },
    },
  },
  {
    route: '/settings/profile',
    heading: 'Profile',
    states: {
      'username refused': async (page) => {
        await page.getByLabel('Username').fill('a-new-username')
        await page.getByRole('button', { name: 'Save' }).click()
        await expect(page.getByRole('alert')).toBeVisible()
      },
    },
  },
  { route: '/settings/sessions', heading: 'Active sessions' },
  { route: '/settings/password', heading: 'Change password' },
  { route: '/admin/users', heading: 'Users' },
  {
    route: '/admin/users/:userId',
    url: '/admin/users/user',
    heading: /@/,
    states: {
      'temporary password': async (page) => {
        await page.getByRole('button', { name: 'Reset password' }).click()
        await expect(page.getByRole('status')).toBeVisible()
      },
    },
  },
  { route: '/admin/audit-log', heading: 'Audit log' },
]

/** Opens a page and waits until its data is on screen. */
async function openPage(page: Page, { route, url, heading }: PageCase) {
  const unhandled = await mockApi(page)
  await page.goto(url ?? route)
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(/^Loading/)).toHaveCount(0)
  expect(unhandled).toEqual([])
}

/** iOS Safari zooms in, and stays zoomed, when a field with text under 16px gets focus. */
async function expectNoZoomingFields(page: Page) {
  const sizes = await page
    .locator('input:not([type=checkbox], [type=hidden]), select, textarea')
    .evaluateAll((fields) => fields.map((field) => parseFloat(getComputedStyle(field).fontSize)))
  expect(sizes.filter((size) => size < 16)).toEqual([])
}

test('every route in App.tsx is covered here', () => {
  const app = readFileSync('src/App.tsx', 'utf8')
  const routes = [...app.matchAll(/path="([^"]+)"/g)].map((match) => match[1])
  expect(pages.map((page) => page.route).sort()).toEqual(routes.sort())
})

for (const pageCase of pages) {
  test.describe(pageCase.route, () => {
    const states: NonNullable<PageCase['states']> = {
      'as loaded': async () => {},
      ...pageCase.states,
    }
    for (const [name, enter] of Object.entries(states)) {
      test(name, async ({ page }) => {
        await openPage(page, pageCase)
        await enter(page)
        await expectNoOverflow(page)
        await expectNoZoomingFields(page)
      })
    }
  })
}
