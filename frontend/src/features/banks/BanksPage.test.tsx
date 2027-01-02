import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import type { Bank } from './api'
import { BankDetailPage } from './BankDetailPage'
import { BanksPage } from './BanksPage'

// react-plaid-link loads Plaid's own embed script and iframe — nothing jsdom can run, and
// no network call MSW could intercept at the API boundary. Stubbed here, driven through its
// onSuccess callback to simulate a user completing Plaid's real Link UI; every actual
// backend call it triggers (link-token, exchange-token) still goes through MSW below.
let capturedOnSuccess: ((publicToken: string) => void) | null = null
const openLinkMock = vi.fn()
vi.mock('react-plaid-link', () => ({
  usePlaidLink: (opts: { token: string; onSuccess: (publicToken: string) => void }) => {
    capturedOnSuccess = opts.onSuccess
    return { open: openLinkMock, ready: opts.token !== '' }
  },
}))

function renderBanksPage() {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/banks']}>
      <Routes>
        <Route path="/banks" element={<BanksPage />} />
        <Route path="/banks/:bankId" element={<BankDetailPage />} />
        <Route path="/accounts/:accountId" element={<Link to="/banks">Back to banks</Link>} />
      </Routes>
    </MemoryRouter>,
  )
}

const chase: Bank = {
  id: 'b1',
  is_plaid_linked: true,
  name: null,
  institution_id: 'ins_1',
  institution_name: 'Chase',
  health: 'healthy',
  last_synced_at: '2026-01-01T00:00:00Z',
  account_count: 2,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

const creditUnion: Bank = {
  id: 'b2',
  is_plaid_linked: false,
  name: 'Local Credit Union',
  institution_id: null,
  institution_name: null,
  health: 'healthy',
  last_synced_at: null,
  account_count: 0,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

function banksResponse(banks: Bank[]) {
  return {
    data: banks,
    pagination: { page: 1, page_size: 25, total_count: banks.length, total_pages: 1 },
  }
}

function accountsResponse(accounts: object[]) {
  return {
    data: accounts,
    pagination: { page: 1, page_size: 25, total_count: accounts.length, total_pages: 1 },
  }
}

const bankAccount = {
  id: 'a1',
  name: 'Chase Checking',
  account_type: 'checking',
  balance: '100.00',
  detail: {},
  is_active: true,
  is_plaid_linked: true,
  bank_id: 'b1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function setupBaseHandlers(banks: Bank[], accounts: object[] = []) {
  server.use(
    http.get('/api/v1/banks', () => HttpResponse.json(banksResponse(banks))),
    http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse(accounts))),
  )
}

/** The button that opens and closes a bank's card, found by the bank's name. */
function bankToggle(name: string) {
  return screen.findByRole('button', { name: new RegExp(name) })
}

describe('BanksPage', () => {
  // The page remembers open banks here, so one test's would leak into the next.
  beforeEach(() => sessionStorage.clear())

  it('lists every bank closed, with its health and account count but no accounts', async () => {
    setupBaseHandlers([chase], [bankAccount])
    renderBanksPage()

    expect(await screen.findByText('Chase')).toBeInTheDocument()
    expect(screen.getByText('Healthy')).toBeInTheDocument()
    expect(screen.getByText(/2 accounts/)).toBeInTheDocument()
    expect(await bankToggle('Chase')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Chase Checking')).not.toBeInTheDocument()
  })

  it('opens and closes each bank on its own', async () => {
    const savings = { ...bankAccount, id: 'a2', name: 'Rainy Day', bank_id: 'b2' }
    setupBaseHandlers([chase, creditUnion], [bankAccount, savings])
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    await userEvent.click(await bankToggle('Local Credit Union'))
    expect(await screen.findByText('Chase Checking')).toBeInTheDocument()
    expect(await screen.findByText('Rainy Day')).toBeInTheDocument()

    await userEvent.click(await bankToggle('Chase'))
    // jsdom never finishes the closing animation, so e2e/desktop.spec.ts checks the rows go away.
    expect(await bankToggle('Chase')).toHaveAttribute('aria-expanded', 'false')
    expect(await bankToggle('Local Credit Union')).toHaveAttribute('aria-expanded', 'true')
  })

  it('opens and closes from the keyboard', async () => {
    setupBaseHandlers([chase], [bankAccount])
    renderBanksPage()

    const toggle = await bankToggle('Chase')
    toggle.focus()
    await userEvent.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('links the whole account row to its page, and is still open on return', async () => {
    setupBaseHandlers([chase], [bankAccount])
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    const row = await screen.findByRole('link', { name: /Chase Checking/ })
    expect(row).toHaveAttribute('href', '/accounts/a1')
    await userEvent.click(within(row).getByText('$100.00'))

    await userEvent.click(await screen.findByRole('link', { name: 'Back to banks' }))
    expect(await bankToggle('Chase')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Chase Checking')).toBeInTheDocument()
  })

  // Holdings requests have no handler here, and the test server fails on any unhandled request.
  it('shows an investment account without its holdings or any edit actions', async () => {
    const requests: string[] = []
    server.events.on('request:start', ({ request }) => requests.push(request.url))
    setupBaseHandlers([chase], [{ ...bankAccount, account_type: 'investment' }])
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    expect(await screen.findByText('Chase Checking')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument()
    expect(requests.filter((url) => url.includes('holdings'))).toEqual([])
    server.events.removeAllListeners()
  })

  it('shows accounts past the first page of results', async () => {
    const second = { ...bankAccount, id: 'a2', name: 'Second Page Savings' }
    setupBaseHandlers([chase])
    server.use(
      http.get('/api/v1/accounts', ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page'))
        return HttpResponse.json({
          data: page === 2 ? [second] : [bankAccount],
          pagination: { page, page_size: 1, total_count: 2, total_pages: 2 },
        })
      }),
    )
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    expect(await screen.findByText('Chase Checking')).toBeInTheDocument()
    expect(screen.getByText('Second Page Savings')).toBeInTheDocument()
  })

  it('says so when a bank has no accounts', async () => {
    setupBaseHandlers([creditUnion])
    renderBanksPage()

    await userEvent.click(await bankToggle('Local Credit Union'))
    expect(await screen.findByText('No accounts at this bank yet.')).toBeInTheDocument()
  })

  it('does not claim a bank is empty when its accounts failed to load', async () => {
    setupBaseHandlers([chase])
    server.use(http.get('/api/v1/accounts', () => new HttpResponse(null, { status: 500 })))
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    expect(await screen.findByText('Failed to load accounts.')).toBeInTheDocument()
    expect(screen.queryByText('No accounts at this bank yet.')).not.toBeInTheDocument()
  })

  it('shows a distinct state for a bank needing reauth', async () => {
    setupBaseHandlers([{ ...chase, health: 'needs_reauth' }])
    renderBanksPage()

    expect(await screen.findByText('Needs reauth')).toBeInTheDocument()
  })

  it('shows a manual bank with a Manual badge and no sync button', async () => {
    setupBaseHandlers([creditUnion])
    renderBanksPage()

    expect(await screen.findByText('Local Credit Union')).toBeInTheDocument()
    expect(screen.getByText('Manual')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unlink' })).toBeInTheDocument()
  })

  it('groups accounts with no bank_id under a trailing "No bank" card', async () => {
    const unassigned = { ...bankAccount, id: 'a2', name: 'Cash Wallet', bank_id: null }
    setupBaseHandlers([chase], [bankAccount, unassigned])
    renderBanksPage()

    const toggle = await bankToggle('No bank')
    expect(screen.queryByText('Cash Wallet')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(await screen.findByText('Cash Wallet')).toBeInTheDocument()
  })

  it('shows an empty state with no banks yet', async () => {
    setupBaseHandlers([])
    renderBanksPage()

    expect(await screen.findByText('No banks yet.')).toBeInTheDocument()
  })

  it('shows an error state instead of hanging when the list fails to load', async () => {
    server.use(
      http.get('/api/v1/banks', () =>
        HttpResponse.json({ error: { code: 'x', message: 'x' } }, { status: 500 }),
      ),
      http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse([]))),
    )
    renderBanksPage()

    expect(await screen.findByText('Failed to load banks.')).toBeInTheDocument()
  })

  it('reaches the bank detail page from the link inside an open bank', async () => {
    setupBaseHandlers([chase], [])
    server.use(http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: chase })))
    renderBanksPage()

    await userEvent.click(await bankToggle('Chase'))
    await userEvent.click(await screen.findByRole('link', { name: 'Bank details' }))

    expect(await screen.findByRole('heading', { name: 'Chase' })).toBeInTheDocument()
    expect(await screen.findByText('No accounts pulled for this bank yet.')).toBeInTheDocument()
  })

  it('unlinking a bank removes it from the list', async () => {
    let unlinked = false
    server.use(
      http.get('/api/v1/banks', () => HttpResponse.json(banksResponse(unlinked ? [] : [chase]))),
      http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse([]))),
      http.delete('/api/v1/banks/b1', () => {
        unlinked = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderBanksPage()

    expect(await screen.findByText('Chase')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Unlink' }))

    await waitFor(() => expect(screen.queryByText('Chase')).not.toBeInTheDocument())
  })

  it('syncing a bank polls the job to completion and refreshes the last-synced time and balances', async () => {
    let jobCallCount = 0
    let synced = false
    server.use(
      http.get('/api/v1/banks', () =>
        HttpResponse.json(
          banksResponse([{ ...chase, last_synced_at: synced ? '2026-02-01T00:00:00Z' : null }]),
        ),
      ),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json(
          accountsResponse([{ ...bankAccount, balance: synced ? '250.00' : '100.00' }]),
        ),
      ),
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json({ data: { job_id: 'job-1' } }, { status: 202 }),
      ),
      http.get('/api/v1/sync/jobs/job-1', () => {
        jobCallCount += 1
        if (jobCallCount < 2) {
          return HttpResponse.json({
            data: {
              id: 'job-1',
              type: 'balance_sync',
              status: 'running',
              progress: null,
              started_at: '2026-02-01T00:00:00Z',
              finished_at: null,
              error: null,
            },
          })
        }
        synced = true
        return HttpResponse.json({
          data: {
            id: 'job-1',
            type: 'balance_sync',
            status: 'succeeded',
            progress: null,
            started_at: '2026-02-01T00:00:00Z',
            finished_at: '2026-02-01T00:00:05Z',
            error: null,
          },
        })
      }),
    )
    renderBanksPage()

    expect(await screen.findByText(/never synced/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sync now' }))

    await waitFor(() => expect(screen.getByText(/last synced/)).toBeInTheDocument(), {
      timeout: 4_000,
    })
    const toggle = await bankToggle('Chase')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(await screen.findByText('$250.00')).toBeInTheDocument()
  }, 8_000)

  it('a failed sync surfaces an error instead of a spinner that never resolves', async () => {
    setupBaseHandlers([chase], [])
    server.use(
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json({ data: { job_id: 'job-2' } }, { status: 202 }),
      ),
      http.get('/api/v1/sync/jobs/job-2', () =>
        HttpResponse.json({
          data: {
            id: 'job-2',
            type: 'balance_sync',
            status: 'failed',
            progress: null,
            started_at: '2026-02-01T00:00:00Z',
            finished_at: '2026-02-01T00:00:05Z',
            error: 'Plaid item revoked.',
          },
        }),
      ),
    )
    renderBanksPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }))

    expect(await screen.findByText('Plaid item revoked.')).toBeInTheDocument()
    expect(await bankToggle('Chase')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: 'Sync now' })).not.toHaveAttribute('data-loading')
  }, 8_000)

  it('shows an error and stops the spinner when the sync cannot start', async () => {
    setupBaseHandlers([chase])
    server.use(
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json(
          {
            error: {
              code: 'plaid_call_limit_reached',
              message: 'Monthly Plaid call limit reached.',
            },
          },
          { status: 429 },
        ),
      ),
    )
    renderBanksPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }))

    expect(await screen.findByText(/Monthly Plaid call limit reached/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sync now' })).not.toHaveAttribute('data-loading')
  })

  it('shows an error and stops the spinner when the job status cannot be fetched', async () => {
    setupBaseHandlers([chase])
    server.use(
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json({ data: { job_id: 'job-3' } }, { status: 202 }),
      ),
      http.get('/api/v1/sync/jobs/job-3', () => new HttpResponse(null, { status: 500 })),
    )
    renderBanksPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Sync now' }))

    expect(await screen.findByText(/Could not check on the sync/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sync now' })).not.toHaveAttribute('data-loading')
  })

  it('linking a bank fetches a Link token, opens Plaid Link, and shows the new bank on success', async () => {
    let linked = false
    server.use(
      http.get('/api/v1/banks', () => HttpResponse.json(banksResponse(linked ? [chase] : []))),
      http.get('/api/v1/accounts', () =>
        HttpResponse.json(accountsResponse(linked ? [bankAccount] : [])),
      ),
      http.post('/api/v1/plaid/link-token', () =>
        HttpResponse.json({
          data: { link_token: 'link-sandbox-abc', expiration: '2026-01-01T00:00:00Z' },
        }),
      ),
      http.post('/api/v1/plaid/exchange-token', async ({ request }) => {
        const body = (await request.json()) as { public_token: string }
        expect(body.public_token).toBe('public-sandbox-xyz')
        linked = true
        return HttpResponse.json({ data: { ...chase, sync_job_id: null } })
      }),
    )
    renderBanksPage()

    expect(await screen.findByText('No banks yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Link a bank' }))

    await waitFor(() => expect(openLinkMock).toHaveBeenCalled())
    capturedOnSuccess?.('public-sandbox-xyz')

    await userEvent.click(await bankToggle('Chase'))
    expect(await screen.findByText('Chase Checking')).toBeInTheDocument()
  })

  it.each([
    { status: 'succeeded', error: null },
    { status: 'failed', error: 'Investment holdings could not be updated: Not supported' },
  ])(
    'follows the import the backend starts for a new bank until it has $status',
    async (end) => {
      let linked = false
      let finished = false
      const syncRequests: string[] = []
      server.use(
        http.get('/api/v1/banks', () => HttpResponse.json(banksResponse(linked ? [chase] : []))),
        http.get('/api/v1/accounts', () =>
          HttpResponse.json(
            accountsResponse(
              linked ? [{ ...bankAccount, balance: finished ? '250.00' : '100.00' }] : [],
            ),
          ),
        ),
        http.post('/api/v1/plaid/exchange-token', () => {
          linked = true
          return HttpResponse.json({ data: { ...chase, sync_job_id: 'job-9' } })
        }),
        http.post('/api/v1/banks/b1/sync', ({ request }) => {
          syncRequests.push(request.url)
          return HttpResponse.json({ data: { job_id: 'job-10' } }, { status: 202 })
        }),
        http.get('/api/v1/sync/jobs/job-9', () =>
          HttpResponse.json({
            data: finished ? { id: 'job-9', ...end } : { id: 'job-9', status: 'running' },
          }),
        ),
      )
      renderBanksPage()
      await screen.findByText('No banks yet.')
      capturedOnSuccess?.('public-sandbox-xyz')

      expect(await screen.findByText(/Importing transactions/)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Sync now' })).toHaveAttribute('data-loading')
      await userEvent.click(await bankToggle('Chase'))
      expect(await screen.findByText('$100.00')).toBeInTheDocument()

      finished = true
      expect(await screen.findByText('$250.00', {}, { timeout: 4_000 })).toBeInTheDocument()
      expect(screen.queryByText(/Importing transactions/)).not.toBeInTheDocument()
      if (end.error) expect(screen.getByText(end.error)).toBeInTheDocument()
      expect(syncRequests).toEqual([])
    },
    8_000,
  )

  it('shows an error if starting the Link flow fails', async () => {
    setupBaseHandlers([])
    server.use(
      http.post('/api/v1/plaid/link-token', () =>
        HttpResponse.json({ error: { code: 'plaid_disabled', message: 'x' } }, { status: 403 }),
      ),
    )
    renderBanksPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Link a bank' }))

    expect(await screen.findByText('Failed to start linking a bank.')).toBeInTheDocument()
  })

  it('adding a bank manually opens a modal and the new bank appears without a manual refresh', async () => {
    let created = false
    server.use(
      http.get('/api/v1/banks', () =>
        HttpResponse.json(banksResponse(created ? [creditUnion] : [])),
      ),
      http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse([]))),
      http.post('/api/v1/banks', async ({ request }) => {
        const body = (await request.json()) as { name: string }
        expect(body.name).toBe('Local Credit Union')
        created = true
        return HttpResponse.json({ data: creditUnion }, { status: 201 })
      }),
    )
    renderBanksPage()

    expect(await screen.findByText('No banks yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add bank manually' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Local Credit Union')
    await userEvent.click(screen.getByRole('button', { name: 'Add bank' }))

    expect(await screen.findByText('Local Credit Union')).toBeInTheDocument()
  })
})
