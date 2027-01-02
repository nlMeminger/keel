import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { AccountDetailPage } from './AccountDetailPage'

function renderAccountDetailPage(accountId = 'a1') {
  return renderWithProviders(
    <MemoryRouter initialEntries={[`/accounts/${accountId}`]}>
      <Link to="/accounts/a2">Go to account a2</Link>
      <Routes>
        <Route path="/accounts/:accountId" element={<AccountDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const creditCard = {
  id: 'a1',
  name: 'Rewards Card',
  account_type: 'credit_card',
  balance: '250.00',
  detail: { credit_limit: 5000, apr: 19.99 },
  is_active: true,
  is_plaid_linked: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const linkedInvestment = {
  ...creditCard,
  name: 'Brokerage',
  account_type: 'investment',
  detail: {},
  is_plaid_linked: true,
  bank_id: 'bank-1',
}

const bank = {
  id: 'bank-1',
  is_plaid_linked: true,
  name: null,
  institution_id: 'ins_1',
  institution_name: 'Chase',
  health: 'healthy',
  last_synced_at: null,
  account_count: 1,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

function transaction(accountId: string, description: string) {
  return {
    id: `${accountId}-${description}`,
    account_id: accountId,
    category_id: null,
    merchant_id: null,
    amount: '-45.00',
    description,
    notes: null,
    date: '2026-01-10',
    pending: false,
    is_transfer: false,
    paired_transaction_id: null,
    transfer_status: 'none',
    created_at: '2026-01-10T00:00:00Z',
    updated_at: '2026-01-10T00:00:00Z',
  }
}

function pageOf(items: object[], page = 1, totalPages = 1) {
  return {
    data: items,
    pagination: { page, page_size: 25, total_count: items.length, total_pages: totalPages },
  }
}

const serverError = () => new HttpResponse(null, { status: 500 })

// What each section asks for. Tests override the ones they are about.
beforeEach(() => {
  server.use(
    http.get('/api/v1/banks/bank-1', () => HttpResponse.json({ data: bank })),
    http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([creditCard]))),
    http.get('/api/v1/accounts/:id/holdings', () => HttpResponse.json(pageOf([]))),
    http.get('/api/v1/accounts/:id/balance-history', () => HttpResponse.json(pageOf([]))),
    http.get('/api/v1/categories', () => HttpResponse.json(pageOf([]))),
    http.get('/api/v1/transactions', () => HttpResponse.json(pageOf([]))),
  )
})

describe('AccountDetailPage', () => {
  it('shows account balance and type-specific detail fields', async () => {
    server.use(http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: creditCard })))
    renderAccountDetailPage()

    expect(await screen.findByRole('heading', { name: 'Rewards Card' })).toBeInTheDocument()
    expect(screen.getByText('$250.00')).toBeInTheDocument()
    expect(screen.getByText('Credit limit: $5,000.00')).toBeInTheDocument()
    expect(screen.getByText('APR (%): 19.99')).toBeInTheDocument()
  })

  it("lists only this account's transactions, without a click", async () => {
    const requestedAccounts: (string | null)[] = []
    server.use(
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: creditCard })),
      http.get('/api/v1/transactions', ({ request }) => {
        requestedAccounts.push(new URL(request.url).searchParams.get('account_id'))
        return HttpResponse.json(pageOf([transaction('a1', 'Groceries run')]))
      }),
    )
    renderAccountDetailPage()

    expect(await screen.findByText(/Groceries run/)).toBeInTheDocument()
    expect(requestedAccounts).toEqual(['a1'])
    expect(screen.queryByRole('link', { name: 'View transactions' })).not.toBeInTheDocument()
  })

  it('searches and pages in place, and starts over on another account', async () => {
    const requests: string[] = []
    server.use(
      http.get('/api/v1/accounts/:id', ({ params }) =>
        HttpResponse.json({ data: { ...creditCard, id: params.id, name: `Card ${params.id}` } }),
      ),
      http.get('/api/v1/transactions', ({ request }) => {
        const query = new URL(request.url).searchParams
        const accountId = query.get('account_id')!
        const page = Number(query.get('page'))
        requests.push(`${accountId} ${query.get('description') ?? ''} ${page}`)
        return HttpResponse.json(pageOf([transaction(accountId, `Page ${page}`)], page, 3))
      }),
    )
    renderAccountDetailPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Description contains'), 'x')
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 2 of 3')

    await userEvent.click(screen.getByRole('link', { name: 'Go to account a2' }))
    expect(await screen.findByRole('heading', { name: 'Card a2' })).toBeInTheDocument()
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByLabelText('Description contains')).toHaveValue('')
    expect(requests).toEqual(['a1  1', 'a1  2', 'a1 x 1', 'a1 x 2', 'a2  1'])
  })

  it('adds a transaction to a manual account without asking which, and deletes one', async () => {
    let transactions = [transaction('a1', 'Old lunch')]
    server.use(
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: creditCard })),
      http.get('/api/v1/transactions', () => HttpResponse.json(pageOf(transactions))),
      http.post('/api/v1/transactions', async ({ request }) => {
        expect(await request.json()).toMatchObject({ account_id: 'a1', amount: '-12' })
        const created = transaction('a1', 'New lunch')
        transactions = [...transactions, created]
        return HttpResponse.json({ data: created }, { status: 201 })
      }),
      http.delete('/api/v1/transactions/:id', ({ params }) => {
        transactions = transactions.filter((txn) => txn.id !== params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderAccountDetailPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Add transaction' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.queryByLabelText('Account')).not.toBeInTheDocument()
    await userEvent.type(dialog.getByLabelText(/Amount/), '-12')
    await userEvent.type(dialog.getByLabelText('Description'), 'New lunch')
    await userEvent.type(dialog.getByLabelText('Date'), '2026-01-10')
    await userEvent.click(dialog.getByRole('button', { name: 'Create transaction' }))

    const oldRow = (await screen.findByText(/Old lunch/)).closest('tr')!
    expect(await screen.findByText(/New lunch/)).toBeInTheDocument()
    await userEvent.click(within(oldRow).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText(/Old lunch/)).not.toBeInTheDocument())
  })

  it('shows a linked investment account read-only, and refreshes it after a sync', async () => {
    let synced = false
    server.use(
      http.get('/api/v1/accounts/a1', () =>
        HttpResponse.json({
          data: { ...linkedInvestment, balance: synced ? '900.00' : '250.00' },
        }),
      ),
      http.get('/api/v1/transactions', () =>
        HttpResponse.json(pageOf([transaction('a1', synced ? 'Dividend' : 'Deposit')])),
      ),
      http.post('/api/v1/banks/bank-1/sync', () => {
        synced = true
        return HttpResponse.json({ data: { job_id: 'j1' } }, { status: 202 })
      }),
      http.get('/api/v1/sync/jobs/j1', () =>
        HttpResponse.json({ data: { id: 'j1', status: 'succeeded', error: null } }),
      ),
    )
    renderAccountDetailPage()

    expect(await screen.findByText(/Deposit/)).toBeInTheDocument()
    expect(await screen.findByText('Healthy')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Chase' })).toHaveAttribute('href', '/banks/bank-1')
    expect(screen.getByRole('heading', { name: 'Holdings' })).toBeInTheDocument()
    for (const name of ['Add holding', 'Add transaction', 'Delete']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }

    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(await screen.findByText(/Dividend/)).toBeInTheDocument()
    expect(await screen.findByText('$900.00')).toBeInTheDocument()
  })

  it("lists each day's final balance, ten days at a time", async () => {
    const entry = (date: string, value: string) => ({ id: `${date} ${value}`, date, value })
    const days = Array.from({ length: 11 }, (_, i) => entry(`2026-01-${31 - i}`, `${100 + i}`))
    server.use(
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: creditCard })),
      http.get('/api/v1/accounts/a1/balance-history', () =>
        // A second, earlier entry on the newest day.
        HttpResponse.json({ data: [days[0], entry('2026-01-31', '999'), ...days.slice(1)] }),
      ),
    )
    renderAccountDetailPage()

    expect(await screen.findByText('$100.00')).toBeInTheDocument()
    expect(screen.queryByText('$999.00')).not.toBeInTheDocument()
    expect(screen.queryByText('2026-01-21')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('2026-01-21')).toBeInTheDocument()
  })

  it('shows an error for each section that fails and keeps the rest', async () => {
    server.use(
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: linkedInvestment })),
      http.get('/api/v1/transactions', () =>
        HttpResponse.json(pageOf([transaction('a1', 'Deposit')])),
      ),
      http.get('/api/v1/banks/bank-1', serverError),
      http.get('/api/v1/accounts/a1/holdings', serverError),
      http.get('/api/v1/accounts/a1/balance-history', serverError),
    )
    renderAccountDetailPage()

    expect(await screen.findByText('Failed to load the bank.')).toBeInTheDocument()
    expect(await screen.findByText('Failed to load holdings.')).toBeInTheDocument()
    expect(await screen.findByText('Failed to load balance history.')).toBeInTheDocument()
    expect(await screen.findByText(/Deposit/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Brokerage' })).toBeInTheDocument()
  })

  it('renames, deactivates and reactivates the account', async () => {
    let account = creditCard
    server.use(
      http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data: account })),
      http.patch('/api/v1/accounts/a1', async ({ request }) => {
        account = { ...account, ...((await request.json()) as { name: string }) }
        return HttpResponse.json({ data: account })
      }),
      http.delete('/api/v1/accounts/a1', () => {
        account = { ...account, is_active: false }
        return new HttpResponse(null, { status: 204 })
      }),
      http.post('/api/v1/accounts/a1/reactivate', () => {
        account = { ...account, is_active: true }
        return HttpResponse.json({ data: account })
      }),
    )
    renderAccountDetailPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await userEvent.type(screen.getByLabelText('Account name'), ' 2')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('heading', { name: 'Rewards Card 2' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }))
    expect(await screen.findByText('deactivated')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add transaction' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }))
    expect(await screen.findByRole('button', { name: 'Add transaction' })).toBeInTheDocument()
  })

  it('points to linking the bank again when its bank was unlinked', async () => {
    const data = { ...linkedInvestment, is_active: false, bank_id: null }
    server.use(http.get('/api/v1/accounts/a1', () => HttpResponse.json({ data })))
    renderAccountDetailPage()

    expect(await screen.findByRole('link', { name: 'Link the bank again' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument()
  })

  it('links a bank-linked account back to its bank', async () => {
    server.use(
      http.get('/api/v1/accounts/a1', () =>
        HttpResponse.json({
          data: { ...creditCard, is_plaid_linked: true, bank_id: 'bank-1' },
        }),
      ),
    )
    renderAccountDetailPage()

    const link = await screen.findByRole('link', { name: 'bank-linked' })
    expect(link).toHaveAttribute('href', '/banks/bank-1')
  })

  it('shows an unlinked bank-linked badge (no link) for an account whose bank was unlinked', async () => {
    server.use(
      http.get('/api/v1/accounts/a1', () =>
        HttpResponse.json({
          data: { ...creditCard, is_plaid_linked: true, bank_id: null },
        }),
      ),
    )
    renderAccountDetailPage()

    expect(await screen.findByText('bank-linked')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'bank-linked' })).not.toBeInTheDocument()
  })

  it("shows a not-found state for an id that doesn't belong to the user (or doesn't exist)", async () => {
    server.use(
      http.get('/api/v1/accounts/a1', () =>
        HttpResponse.json(
          { error: { code: 'not_found', message: 'Account not found.' } },
          { status: 404 },
        ),
      ),
    )
    renderAccountDetailPage()

    expect(await screen.findByText('Account not found.')).toBeInTheDocument()
  })

  it('offers a retry when the account fails to load for another reason', async () => {
    server.use(http.get('/api/v1/accounts/a1', serverError))
    renderAccountDetailPage()

    expect(await screen.findByText('Failed to load the account.')).toBeInTheDocument()
    expect(screen.queryByText('Account not found.')).not.toBeInTheDocument()
  })
})
