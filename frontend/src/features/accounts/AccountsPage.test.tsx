import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { AccountsPage } from './AccountsPage'

function renderAccountsPage() {
  return renderWithProviders(
    <MemoryRouter>
      <AccountsPage />
    </MemoryRouter>,
  )
}

function banksResponse(banks: object[]) {
  return {
    data: banks,
    pagination: { page: 1, page_size: 25, total_count: banks.length, total_pages: 1 },
  }
}

const myBank = {
  id: 'bank1',
  is_plaid_linked: false,
  name: 'My Bank',
  institution_id: null,
  institution_name: null,
  health: 'healthy',
  last_synced_at: null,
  account_count: 0,
  created_at: '2026-01-01T00:00:00Z',
}

const baseAccount = {
  id: 'a1',
  name: 'Checking',
  account_type: 'checking',
  balance: '100.00',
  detail: {},
  is_active: true,
  is_plaid_linked: false,
  bank_id: 'bank1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

// CreateAccountForm fetches the bank list even before its modal is opened.
beforeEach(() => {
  server.use(http.get('/api/v1/banks', () => HttpResponse.json(banksResponse([myBank]))))
})

describe('AccountsPage', () => {
  it('lists accounts', async () => {
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [baseAccount],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        }),
      ),
    )
    renderAccountsPage()

    expect(await screen.findByText(/Checking/)).toBeInTheDocument()
  })

  it("links an account's name to its detail page", async () => {
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [baseAccount],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        }),
      ),
    )
    renderAccountsPage()

    const link = await screen.findByRole('link', { name: 'Checking' })
    expect(link).toHaveAttribute('href', '/accounts/a1')
  })

  it('creates an account under an existing bank and the list updates without a manual refresh', async () => {
    let created = false
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: created ? [baseAccount] : [],
          pagination: { page: 1, page_size: 25, total_count: created ? 1 : 0, total_pages: 1 },
        }),
      ),
      http.post('/api/v1/accounts', async ({ request }) => {
        const body = (await request.json()) as { bank_id: string }
        expect(body.bank_id).toBe('bank1')
        created = true
        return HttpResponse.json({ data: baseAccount }, { status: 201 })
      }),
    )
    renderAccountsPage()

    await userEvent.click(screen.getByRole('button', { name: 'Add account' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Checking')
    await userEvent.selectOptions(screen.getByLabelText('Bank'), 'bank1')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText(/Checking/)).toBeInTheDocument()
  })

  it('creating a new bank inline creates it before the account and scopes the account to it', async () => {
    let bankCreated = false
    let accountCreated = false
    server.use(
      http.get('/api/v1/banks', () =>
        HttpResponse.json(banksResponse(bankCreated ? [myBank] : [])),
      ),
      http.post('/api/v1/banks', async ({ request }) => {
        const body = (await request.json()) as { name: string }
        expect(body.name).toBe('New Credit Union')
        bankCreated = true
        return HttpResponse.json({ data: { ...myBank, id: 'bank2' } }, { status: 201 })
      }),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: accountCreated ? [baseAccount] : [],
          pagination: {
            page: 1,
            page_size: 25,
            total_count: accountCreated ? 1 : 0,
            total_pages: 1,
          },
        }),
      ),
      http.post('/api/v1/accounts', async ({ request }) => {
        const body = (await request.json()) as { bank_id: string }
        expect(body.bank_id).toBe('bank2')
        accountCreated = true
        return HttpResponse.json({ data: baseAccount }, { status: 201 })
      }),
    )
    renderAccountsPage()

    await userEvent.click(screen.getByRole('button', { name: 'Add account' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Checking')
    await userEvent.selectOptions(screen.getByLabelText('Bank'), '__new__')
    await userEvent.type(await screen.findByLabelText('New bank name'), 'New Credit Union')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText(/Checking/)).toBeInTheDocument()
  })

  it('switching account type changes which detail fields are shown', async () => {
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [],
          pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 },
        }),
      ),
    )
    renderAccountsPage()

    await userEvent.click(screen.getByRole('button', { name: 'Add account' }))
    await screen.findByLabelText('Name')
    expect(screen.queryByText('Credit limit')).not.toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'credit_card')
    await userEvent.type(await screen.findByLabelText('Credit limit'), '5000')
    expect(screen.getByLabelText('Credit limit')).toHaveValue('$5,000')
    await userEvent.type(screen.getByLabelText('APR (%)'), '19.99')
    expect(screen.getByLabelText('APR (%)')).toHaveValue('19.99')
  })

  it('groups accounts by type and totals assets, liabilities, and net worth', async () => {
    const savings = {
      ...baseAccount,
      id: 'a2',
      name: 'Savings',
      account_type: 'savings',
      balance: '200.00',
    }
    const creditCard = {
      ...baseAccount,
      id: 'a3',
      name: 'Credit Card',
      account_type: 'credit_card',
      balance: '50.00',
    }
    const creditCard2 = {
      ...baseAccount,
      id: 'a4',
      name: 'Other Credit Card',
      account_type: 'credit_card',
      balance: '25.00',
    }
    server.use(
      http.get('/api/v1/accounts', () =>
        HttpResponse.json({
          data: [baseAccount, savings, creditCard, creditCard2],
          pagination: { page: 1, page_size: 25, total_count: 4, total_pages: 1 },
        }),
      ),
    )
    renderAccountsPage()

    expect(await screen.findByText('Banking')).toBeInTheDocument()
    expect(screen.getByText('$50.00')).toBeInTheDocument() // Credit Card's own row
    expect(screen.getByText('Credit')).toBeInTheDocument()
    expect(screen.queryByText('Investments')).not.toBeInTheDocument()
    expect(screen.queryByText('Loans')).not.toBeInTheDocument()

    expect(screen.getByText('Total assets')).toBeInTheDocument()
    expect(screen.getByText('$300.00')).toBeInTheDocument() // 100 + 200
    expect(screen.getByText('Total liabilities')).toBeInTheDocument()
    expect(screen.getByText('$75.00')).toBeInTheDocument() // 50 + 25
    expect(screen.getByText('Net worth')).toBeInTheDocument()
    expect(screen.getByText('$225.00')).toBeInTheDocument() // 300 - 75
  })

  it('deactivating an account removes it from the default (active-only) list', async () => {
    let active = true
    server.use(
      http.get('/api/v1/accounts', ({ request }) => {
        const url = new URL(request.url)
        const activeParam = url.searchParams.get('active')
        const matches = activeParam === 'true' ? active : !active
        return HttpResponse.json({
          data: matches ? [baseAccount] : [],
          pagination: { page: 1, page_size: 25, total_count: matches ? 1 : 0, total_pages: 1 },
        })
      }),
      http.delete('/api/v1/accounts/a1', () => {
        active = false
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderAccountsPage()

    expect(await screen.findByText(/Checking/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }))

    await waitFor(() => expect(screen.queryByText(/Checking/)).not.toBeInTheDocument())
  })

  describe('deactivated accounts', () => {
    /** Serves one deactivated account until it is reactivated, then shows the deactivated list. */
    async function showDeactivated(account: object) {
      let active = false
      server.use(
        http.get('/api/v1/accounts', ({ request }) => {
          const matches = new URL(request.url).searchParams.get('active') === String(active)
          return HttpResponse.json({
            data: matches ? [{ ...baseAccount, ...account, is_active: active }] : [],
            pagination: { page: 1, page_size: 25, total_count: matches ? 1 : 0, total_pages: 1 },
          })
        }),
        http.post('/api/v1/accounts/a1/reactivate', () => {
          active = true
          return HttpResponse.json({ data: { ...baseAccount, ...account } })
        }),
      )
      renderAccountsPage()
      await userEvent.click(screen.getByLabelText('Show deactivated accounts only'))
      await screen.findByText('Checking')
    }

    it('reactivating one moves it back to the active list', async () => {
      await showDeactivated({ is_plaid_linked: true })
      expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }))

      await waitFor(() => expect(screen.queryByText('Checking')).not.toBeInTheDocument())
      await userEvent.click(screen.getByLabelText('Show deactivated accounts only'))
      expect(await screen.findByText('Checking')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument()
    })

    it('shows why reactivating failed', async () => {
      await showDeactivated({})
      server.use(
        http.post('/api/v1/accounts/a1/reactivate', () =>
          HttpResponse.json(
            { error: { code: 'bank_unlinked', message: "Link this account's bank again." } },
            { status: 409 },
          ),
        ),
      )

      await userEvent.click(screen.getByRole('button', { name: 'Reactivate' }))

      expect(await screen.findByRole('alert')).toHaveTextContent("Link this account's bank again.")
      expect(screen.getByText('Checking')).toBeInTheDocument()
    })

    it('points to the banks page instead when the bank was unlinked', async () => {
      await showDeactivated({ is_plaid_linked: true, bank_id: null })

      expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Link the bank again' })).toHaveAttribute(
        'href',
        '/banks',
      )
    })
  })

  describe('editing', () => {
    /** Serves one account and applies saves to it, recording what each save sent. */
    function serveAccount(account: typeof baseAccount) {
      const state = { account, saves: [] as unknown[] }
      server.use(
        http.get('/api/v1/accounts', () =>
          HttpResponse.json({
            data: [state.account],
            pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
          }),
        ),
        http.patch('/api/v1/accounts/a1', async ({ request }) => {
          const body = (await request.json()) as Partial<typeof baseAccount>
          state.saves.push(body)
          state.account = { ...state.account, ...body }
          return HttpResponse.json({ data: state.account })
        }),
      )
      return state
    }

    async function rename(name: string) {
      const input = screen.getByLabelText('Account name')
      await userEvent.clear(input)
      await userEvent.type(input, name)
    }

    it('renaming sends only the name', async () => {
      const state = serveAccount(baseAccount)
      renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await rename('Everyday')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByText('Everyday')).toBeInTheDocument()
      expect(state.saves).toEqual([{ name: 'Everyday' }])
    })

    it('changing the balance sends only the balance', async () => {
      const state = serveAccount(baseAccount)
      renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await userEvent.clear(screen.getByLabelText('Account balance'))
      await userEvent.type(screen.getByLabelText('Account balance'), '250')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(state.saves).toEqual([{ balance: '250' }]))
    })

    it('starts from the values on screen each time, not ones typed or loaded earlier', async () => {
      const state = serveAccount(baseAccount)
      const { queryClient } = renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await rename('Abandoned')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      state.account = { ...baseAccount, balance: '175.00' }
      await queryClient.invalidateQueries()
      await screen.findByText('$175.00', { selector: 'li *' })
      await userEvent.click(screen.getByRole('button', { name: 'Edit' }))

      expect(screen.getByLabelText('Account name')).toHaveValue('Checking')
      expect(screen.getByLabelText('Account balance')).toHaveValue('$175.00')
    })

    it('a balance that changes while the form is open is not put back', async () => {
      const state = serveAccount(baseAccount)
      const { queryClient } = renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      state.account = { ...baseAccount, balance: '175.00' }
      await queryClient.invalidateQueries()
      await rename('Everyday')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(state.saves).toEqual([{ name: 'Everyday' }]))
    })

    it('a linked account has no balance field', async () => {
      serveAccount({ ...baseAccount, is_plaid_linked: true })
      renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))

      expect(screen.getByLabelText('Account name')).toBeInTheDocument()
      expect(screen.queryByLabelText('Account balance')).not.toBeInTheDocument()
    })

    it('shows why a save was refused', async () => {
      serveAccount(baseAccount)
      server.use(
        http.patch('/api/v1/accounts/a1', () =>
          HttpResponse.json(
            { error: { code: 'plaid_linked_account', message: 'Not allowed here.' } },
            { status: 403 },
          ),
        ),
      )
      renderAccountsPage()

      await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
      await rename('Everyday')
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed here.')
    })
  })
})
