import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { TransactionsPage } from './TransactionsPage'

function renderTransactionsPage(initialPath = '/transactions') {
  return renderWithProviders(
    <MemoryRouter initialEntries={[initialPath]}>
      <TransactionsPage />
    </MemoryRouter>,
  )
}

function pageOf(items: object[]) {
  return {
    data: items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  }
}

const account = {
  id: 'a1',
  name: 'Checking',
  account_type: 'checking',
  balance: '0',
  detail: {},
  is_active: true,
  is_plaid_linked: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const linkedAccount = {
  ...account,
  id: 'linked',
  name: 'Linked checking',
  is_plaid_linked: true,
}

const groceries = {
  id: 'cat1',
  owner_id: null,
  primary_category: 'Groceries',
  detailed_category: null,
  icon: null,
  color: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const txn = {
  id: 't1',
  account_id: 'a1',
  category_id: 'cat1',
  merchant_id: null,
  amount: '-45.00',
  description: 'Groceries run',
  notes: null,
  date: '2026-01-10',
  pending: false,
  is_transfer: false,
  paired_transaction_id: null,
  transfer_status: 'none',
  created_at: '2026-01-10T00:00:00Z',
  updated_at: '2026-01-10T00:00:00Z',
}

function setupBaseHandlers(transactions: object[], suggested: object[] = []) {
  server.use(
    http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([account]))),
    http.get('/api/v1/categories', () => HttpResponse.json(pageOf([groceries]))),
    http.get('/api/v1/transactions', ({ request }) => {
      const status = new URL(request.url).searchParams.get('transfer_status')
      return HttpResponse.json(pageOf(status === 'suggested' ? suggested : transactions))
    }),
  )
}

/** These accounts, with one transaction on each. */
function setupAccounts(active: (typeof account)[], inactive: (typeof account)[] = []) {
  setupBaseHandlers(
    [...active, ...inactive].map(({ id }) => ({
      ...txn,
      id: `on-${id}`,
      account_id: id,
      description: `On ${id}`,
    })),
  )
  server.use(
    http.get('/api/v1/accounts', ({ request }) => {
      const isInactive = new URL(request.url).searchParams.get('active') === 'false'
      return HttpResponse.json(pageOf(isInactive ? inactive : active))
    }),
  )
}

/** Picks from an open category list. jsdom does no layout, so Mantine takes the list for
 * off screen and hides it, hence `hidden`. */
async function pickCategory(name: string) {
  const list = await screen.findByRole('listbox', { hidden: true })
  await userEvent.click(within(list).getByRole('option', { name, hidden: true }))
}

describe('TransactionsPage', () => {
  it('lists transactions with resolved category name', async () => {
    setupBaseHandlers([txn])
    renderTransactionsPage()

    expect(await screen.findByText(/Groceries run/)).toBeInTheDocument()
    const category = screen.getByRole('combobox', { name: 'Category for Groceries run' })
    await waitFor(() => expect(category).toHaveValue('Groceries'))
    expect(screen.getByText('-$45.00')).toBeInTheDocument()
  })

  it('finds transactions by category and moves one to another category', async () => {
    const transfer = { ...groceries, id: 'cat2', primary_category: 'Transfer' }
    let categoryId: string | null = 'cat2'
    server.use(
      http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([account]))),
      http.get('/api/v1/categories', () => HttpResponse.json(pageOf([groceries, transfer]))),
      http.get('/api/v1/transactions', ({ request }) => {
        const params = new URL(request.url).searchParams
        const filter = params.get('category_id')
        const shown = !params.has('transfer_status') && (!filter || filter === categoryId)
        return HttpResponse.json(pageOf(shown ? [{ ...txn, category_id: categoryId }] : []))
      }),
      http.patch('/api/v1/transactions/t1', async ({ request }) => {
        const body = (await request.json()) as { category_id: string | null }
        categoryId = body.category_id
        return HttpResponse.json({ data: { ...txn, category_id: categoryId } })
      }),
    )
    const { queryClient } = renderTransactionsPage()
    queryClient.setQueryData(['reports', 'cash-flow'], [])
    queryClient.setQueryData(['budgets'], [])
    queryClient.setQueryData(['dashboard-summary'], {})
    const picker = { name: 'Category for Groceries run' }

    await screen.findByRole('option', { name: 'Transfer' })
    await userEvent.selectOptions(screen.getByLabelText('Filter by category'), 'cat2')
    await userEvent.click(await screen.findByRole('combobox', picker))
    await pickCategory('Groceries')

    // It no longer matches the filter, and every total is out of date.
    await waitFor(() => expect(screen.queryByRole('combobox', picker)).not.toBeInTheDocument())
    expect(categoryId).toBe('cat1')
    for (const key of [['reports', 'cash-flow'], ['budgets'], ['dashboard-summary']]) {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true)
    }

    await userEvent.selectOptions(screen.getByLabelText('Filter by category'), '')
    await userEvent.click(await screen.findByRole('combobox', picker))
    await pickCategory('Uncategorized')
    await waitFor(() => expect(screen.getByRole('combobox', picker)).toHaveValue('Uncategorized'))
    expect(categoryId).toBeNull()
  })

  it('keeps the old category and says why when a change is refused', async () => {
    setupBaseHandlers([txn])
    server.use(
      http.patch('/api/v1/transactions/t1', () =>
        HttpResponse.json(
          { error: { code: 'not_found', message: 'Category not found.' } },
          { status: 404 },
        ),
      ),
    )
    renderTransactionsPage()

    const picker = await screen.findByRole('combobox', { name: 'Category for Groceries run' })
    await waitFor(() => expect(picker).toHaveValue('Groceries'))
    await userEvent.click(picker)
    await pickCategory('Uncategorized')

    expect(await screen.findByText('Could not save: Category not found.')).toBeInTheDocument()
    expect(picker).toHaveValue('Groceries')
  })

  it('does not offer to change the category of a confirmed transfer', async () => {
    setupBaseHandlers([{ ...txn, is_transfer: true, transfer_status: 'confirmed' }])
    renderTransactionsPage()

    expect(await screen.findByText('Groceries run')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /^Category for/ })).not.toBeInTheDocument()
  })

  it('undoes a confirmed transfer, so its category can be changed again', async () => {
    let transaction: object = { ...txn, is_transfer: true, transfer_status: 'confirmed' }
    setupBaseHandlers([])
    server.use(
      http.get('/api/v1/transactions', ({ request }) => {
        const suggested = new URL(request.url).searchParams.has('transfer_status')
        return HttpResponse.json(pageOf(suggested ? [] : [transaction]))
      }),
      http.patch('/api/v1/transactions/t1', async ({ request }) => {
        expect(await request.json()).toEqual({ transfer_status: 'rejected' })
        transaction = { ...txn, category_id: null, transfer_status: 'rejected' }
        return HttpResponse.json({ data: transaction })
      }),
    )
    const { queryClient } = renderTransactionsPage()
    queryClient.setQueryData(['budgets'], [])

    await userEvent.click(await screen.findByRole('button', { name: 'Undo transfer' }))

    expect(await screen.findByRole('combobox', { name: 'Category for Groceries run' })).toHaveValue(
      'Uncategorized',
    )
    expect(screen.queryByRole('button', { name: 'Undo transfer' })).not.toBeInTheDocument()
    expect(queryClient.getQueryState(['budgets'])?.isInvalidated).toBe(true)
  })

  it('says why when undoing a transfer is refused', async () => {
    setupBaseHandlers([{ ...txn, is_transfer: true, transfer_status: 'confirmed' }])
    server.use(
      http.patch('/api/v1/transactions/t1', () =>
        HttpResponse.json(
          { error: { code: 'no_transfer', message: 'This is not a transfer.' } },
          { status: 409 },
        ),
      ),
    )
    renderTransactionsPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Undo transfer' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not undo: This is not a transfer.',
    )
  })

  it('shows suggested transfers with confirm/reject controls', async () => {
    const suggestedTxn = {
      ...txn,
      id: 't2',
      transfer_status: 'suggested',
      description: 'Transfer out',
    }
    setupBaseHandlers([], [suggestedTxn])
    renderTransactionsPage()

    expect(await screen.findByText(/Transfer out \(-\$45\.00\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm transfer' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not a transfer' })).toBeInTheDocument()
  })

  it('confirming a suggested transfer updates the list without a manual reload', async () => {
    const suggestedTxn = {
      ...txn,
      id: 't2',
      transfer_status: 'suggested',
      description: 'Transfer out',
    }
    let confirmed = false
    server.use(
      http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([account]))),
      http.get('/api/v1/categories', () => HttpResponse.json(pageOf([groceries]))),
      http.get('/api/v1/transactions', ({ request }) => {
        const status = new URL(request.url).searchParams.get('transfer_status')
        if (status === 'suggested') {
          return HttpResponse.json(pageOf(confirmed ? [] : [suggestedTxn]))
        }
        return HttpResponse.json(pageOf([]))
      }),
      http.patch('/api/v1/transactions/t2', () => {
        confirmed = true
        return HttpResponse.json({ data: { ...suggestedTxn, transfer_status: 'confirmed' } })
      }),
    )
    renderTransactionsPage()

    expect(await screen.findByText(/Transfer out/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm transfer' }))

    await waitFor(() => expect(screen.queryByText(/Transfer out/)).not.toBeInTheDocument())
  })

  it('creates a transaction', async () => {
    let created = false
    server.use(
      http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([account]))),
      http.get('/api/v1/categories', () => HttpResponse.json(pageOf([groceries]))),
      http.get('/api/v1/transactions', ({ request }) => {
        const status = new URL(request.url).searchParams.get('transfer_status')
        if (status === 'suggested') return HttpResponse.json(pageOf([]))
        return HttpResponse.json(pageOf(created ? [txn] : []))
      }),
      http.post('/api/v1/transactions', async ({ request }) => {
        expect(await request.json()).toMatchObject({ amount: '-1045.00' })
        created = true
        return HttpResponse.json({ data: txn }, { status: 201 })
      }),
    )
    renderTransactionsPage()

    await waitFor(() => expect(screen.queryByText(/Loading transactions/)).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
    await userEvent.selectOptions(await screen.findByLabelText('Account'), 'a1')
    await userEvent.type(screen.getByLabelText(/Amount/), '-1045.00')
    expect(screen.getByLabelText(/Amount/)).toHaveValue('-$1,045.00')
    await userEvent.type(screen.getByLabelText('Description'), 'Groceries run')
    await userEvent.type(screen.getByLabelText('Date'), '2026-01-10')
    await userEvent.click(screen.getByRole('button', { name: 'Create transaction' }))

    expect(await screen.findByText(/Groceries run/)).toBeInTheDocument()
  })

  it('offers only manual accounts for a new transaction, and says why one is refused', async () => {
    setupAccounts([account, linkedAccount])
    server.use(
      http.post('/api/v1/transactions', () =>
        HttpResponse.json(
          { error: { code: 'plaid_linked_account', message: 'It comes from the bank.' } },
          { status: 403 },
        ),
      ),
    )
    renderTransactionsPage()

    await userEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
    const dialog = within(await screen.findByRole('dialog'))
    await dialog.findByRole('option', { name: 'Checking' })
    expect(dialog.queryByRole('option', { name: 'Linked checking' })).not.toBeInTheDocument()

    await userEvent.selectOptions(dialog.getByLabelText('Account'), 'a1')
    await userEvent.type(dialog.getByLabelText(/Amount/), '-1')
    await userEvent.type(dialog.getByLabelText('Description'), 'Lunch')
    await userEvent.type(dialog.getByLabelText('Date'), '2026-01-10')
    await userEvent.click(dialog.getByRole('button', { name: 'Create transaction' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('It comes from the bank.')
  })

  it('explains why nothing can be added when every account is linked', async () => {
    setupAccounts([linkedAccount])
    renderTransactionsPage()

    await userEvent.click(screen.getByRole('button', { name: 'Add transaction' }))

    expect(await screen.findByText(/You have no manual accounts/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create transaction' })).not.toBeInTheDocument()
  })

  it('offers Delete only on manual accounts, deactivated ones included', async () => {
    setupAccounts(
      [account, linkedAccount],
      [
        { ...account, id: 'old-manual', is_active: false },
        { ...linkedAccount, id: 'unlinked-bank', is_active: false },
      ],
    )
    renderTransactionsPage()

    const buttonIn = (accountId: string) =>
      within(screen.getByText(`On ${accountId}`).closest('tr')!).queryByRole('button', {
        name: 'Delete',
      })
    await screen.findByText('On a1')
    await waitFor(() => expect(buttonIn('a1')).toBeInTheDocument())
    await waitFor(() => expect(buttonIn('old-manual')).toBeInTheDocument())
    expect(buttonIn('linked')).not.toBeInTheDocument()
    expect(buttonIn('unlinked-bank')).not.toBeInTheDocument()
  })

  it('says why when a delete is refused', async () => {
    setupBaseHandlers([txn])
    server.use(
      http.delete('/api/v1/transactions/t1', () =>
        HttpResponse.json(
          { error: { code: 'plaid_linked_account', message: 'It comes from the bank.' } },
          { status: 403 },
        ),
      ),
    )
    renderTransactionsPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete: It comes from the bank.',
    )
  })

  it('pre-filters by account when arriving via a ?account_id= deep link', async () => {
    let requestedAccountId: string | null = null
    server.use(
      http.get('/api/v1/accounts', () => HttpResponse.json(pageOf([account]))),
      http.get('/api/v1/categories', () => HttpResponse.json(pageOf([groceries]))),
      http.get('/api/v1/transactions', ({ request }) => {
        const url = new URL(request.url)
        if (url.searchParams.get('transfer_status') === 'suggested') {
          return HttpResponse.json(pageOf([]))
        }
        requestedAccountId = url.searchParams.get('account_id')
        return HttpResponse.json(pageOf([txn]))
      }),
    )
    renderTransactionsPage('/transactions?account_id=a1')

    expect(await screen.findByText(/Groceries run/)).toBeInTheDocument()
    expect(requestedAccountId).toBe('a1')
    expect(screen.getByLabelText('Filter by account')).toHaveValue('a1')
  })
})
