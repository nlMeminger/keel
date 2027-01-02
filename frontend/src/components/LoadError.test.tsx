import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AccountsPage } from '../features/accounts/AccountsPage'
import { HoldingsSection } from '../features/accounts/HoldingsSection'
import { UserDetailPage } from '../features/admin/users/UserDetailPage'
import { AssetsPage } from '../features/assets/AssetsPage'
import { SessionsPage } from '../features/auth/SessionsPage'
import { BankDetailPage } from '../features/banks/BankDetailPage'
import { BudgetsPage } from '../features/budgets/BudgetsPage'
import { CategoriesPage } from '../features/categories/CategoriesPage'
import { CategoryRulesPage } from '../features/category-rules/CategoryRulesPage'
import { DashboardPage } from '../features/dashboard/DashboardPage'
import { GoalsPage } from '../features/goals/GoalsPage'
import { MerchantsPage } from '../features/merchants/MerchantsPage'
import { NotificationsPage } from '../features/notifications/NotificationsPage'
import { RecurringTransactionsPage } from '../features/recurring-transactions/RecurringTransactionsPage'
import { ReportsPage } from '../features/reports/ReportsPage'
import { TransactionsPage } from '../features/transactions/TransactionsPage'
import { server } from '../test/mocks/server'
import { renderWithProviders } from '../test/render'
import { AdminRoute } from './AdminRoute'

const bank = {
  id: 'b1',
  name: 'First Bank',
  institution_name: null,
  is_plaid_linked: false,
  health: 'healthy',
  last_synced_at: null,
}

/** What each page calls its data in the error, and the API path that data comes from. */
const cases: [what: string, path: string, page: ReactElement][] = [
  ['dashboard', '/dashboard/summary', <DashboardPage />],
  ['net worth history', '/reports/net-worth-history', <ReportsPage />],
  ['cash flow', '/reports/cash-flow', <ReportsPage />],
  ['spending by category', '/reports/spending-by-category', <ReportsPage />],
  ['credit health', '/reports/credit-health', <ReportsPage />],
  ['investments', '/reports/investments', <ReportsPage />],
  ['accounts', '/accounts', <AccountsPage />],
  ['accounts', '/accounts', <BankDetailPage />],
  ['holdings', '/accounts/a1/holdings', <HoldingsSection accountId="a1" isLinked={false} />],
  ['transactions', '/transactions', <TransactionsPage />],
  ['budgets', '/budgets', <BudgetsPage />],
  ['goals', '/goals', <GoalsPage />],
  ['assets', '/assets', <AssetsPage />],
  ['recurring transactions', '/recurring-transactions', <RecurringTransactionsPage />],
  ['merchants', '/merchants', <MerchantsPage />],
  ['system categories', '/categories', <CategoriesPage />],
  ['your categories', '/categories', <CategoriesPage />],
  ['category rules', '/category-rules', <CategoryRulesPage />],
  ['notifications', '/notifications', <NotificationsPage />],
  ['sessions', '/auth/sessions', <SessionsPage />],
  ['user', '/admin/users/u1', <UserDetailPage />],
  ['your account', '/auth/me', <AdminRoute />],
]

describe('LoadError', () => {
  it.each(cases)('replaces Loading with an error for %s (%s)', async (what, path, page) => {
    // Every request fails, except the bank that BankDetailPage needs to get to its accounts.
    const requested: string[] = []
    server.use(
      http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: bank })),
      http.get('/api/v1/*', ({ request }) => {
        requested.push(new URL(request.url).pathname)
        return new HttpResponse(null, { status: 500 })
      }),
    )
    renderWithProviders(
      <MemoryRouter initialEntries={['/b1/u1']}>
        <Routes>
          <Route path="/:bankId/:userId" element={page} />
        </Routes>
      </MemoryRouter>,
    )

    const message = await screen.findByText(`Failed to load ${what}.`)
    await waitFor(() => expect(screen.queryByText(/^Loading/)).not.toBeInTheDocument())

    // Try again sends the failed request again.
    const count = () => requested.filter((url) => url === `/api/v1${path}`).length
    const before = count()
    await userEvent.click(message.parentElement!.querySelector('button')!)
    await waitFor(() => expect(count()).toBe(before + 1))
  })

  it('keeps data that is already on screen when a background refresh fails', async () => {
    server.use(
      http.get(
        '/api/v1/merchants',
        () =>
          HttpResponse.json({
            data: [{ id: 'm1', name: 'Corner Shop', aliases: [] }],
            pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 },
          }),
        { once: true },
      ),
      http.get('/api/v1/merchants', () => new HttpResponse(null, { status: 500 })),
    )
    const { queryClient } = renderWithProviders(<MerchantsPage />)
    expect(await screen.findByText('Corner Shop')).toBeInTheDocument()

    await queryClient.refetchQueries()
    expect(queryClient.getQueryCache().getAll()[0].state.status).toBe('error')
    expect(screen.getByText('Corner Shop')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
