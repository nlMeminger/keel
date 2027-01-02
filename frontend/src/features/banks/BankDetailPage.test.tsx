import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { AccountDetailPage } from '../accounts/AccountDetailPage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { BankDetailPage } from './BankDetailPage'

function renderBankDetailPage(bankId = 'b1') {
  return renderWithProviders(
    <MemoryRouter initialEntries={[`/banks/${bankId}`]}>
      <Routes>
        <Route path="/banks/:bankId" element={<BankDetailPage />} />
        <Route path="/accounts/:accountId" element={<AccountDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const chase = {
  id: 'b1',
  is_plaid_linked: true,
  name: null,
  institution_id: 'ins_1',
  institution_name: 'Chase',
  health: 'healthy' as const,
  last_synced_at: '2026-01-01T00:00:00Z',
  account_count: 1,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

const localCreditUnion = {
  id: 'b2',
  is_plaid_linked: false,
  name: 'Local Credit Union',
  institution_id: null,
  institution_name: null,
  health: 'healthy' as const,
  last_synced_at: null,
  account_count: 0,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

const checking = {
  id: 'a1',
  name: 'Chase Checking',
  account_type: 'checking',
  balance: '500.00',
  detail: {},
  is_active: true,
  is_plaid_linked: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const emptyPage = {
  data: [],
  pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 },
}

describe('BankDetailPage', () => {
  beforeEach(() =>
    server.use(
      http.get('/api/v1/banks/:bankId/account-matches', () =>
        HttpResponse.json({ data: { accounts: [], previous_accounts: [] } }),
      ),
    ),
  )

  it("shows the bank's header and only the accounts scoped to it", async () => {
    server.use(
      http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: chase })),
      http.get('/api/v1/accounts', ({ request }) => {
        const url = new URL(request.url)
        expect(url.searchParams.get('bank_id')).toBe('b1')
        return HttpResponse.json({
          data: [checking],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        })
      }),
    )
    renderBankDetailPage()

    expect(await screen.findByRole('heading', { name: 'Chase' })).toBeInTheDocument()
    expect(await screen.findByText('Chase Checking')).toBeInTheDocument()
  })

  it('shows a not-found state for a bank id that does not belong to the user (or does not exist)', async () => {
    server.use(
      http.get('/api/v1/banks/b1', () =>
        HttpResponse.json(
          { error: { code: 'not_found', message: 'Bank not found.' } },
          { status: 404 },
        ),
      ),
    )
    renderBankDetailPage()

    expect(await screen.findByText('Bank not found.')).toBeInTheDocument()
  })

  it('shows a manual bank with a Manual badge and no sync button', async () => {
    server.use(
      http.get('/api/v1/banks/b2', () => HttpResponse.json({ data: localCreditUnion })),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [],
          pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 },
        }),
      ),
    )
    renderBankDetailPage('b2')

    expect(await screen.findByRole('heading', { name: 'Local Credit Union' })).toBeInTheDocument()
    expect(screen.getByText('Manual')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument()
  })

  it('forwards to the account detail page when an account is clicked', async () => {
    server.use(
      http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: chase })),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [checking],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        }),
      ),
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: checking })),
      http.get('/api/v1/accounts/a1/balance-history', () => HttpResponse.json(emptyPage)),
      http.get('/api/v1/transactions', () => HttpResponse.json(emptyPage)),
      http.get('/api/v1/categories', () => HttpResponse.json(emptyPage)),
    )
    renderBankDetailPage()

    await userEvent.click(await screen.findByRole('link', { name: 'Chase Checking' }))

    expect(await screen.findByRole('heading', { name: 'Chase Checking' })).toBeInTheDocument()
    expect(await screen.findByText('bank-linked')).toBeInTheDocument()
  })
})
