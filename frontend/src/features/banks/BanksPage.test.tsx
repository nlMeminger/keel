import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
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

describe('BanksPage', () => {
  it('lists every bank with health, account count, and nested accounts', async () => {
    setupBaseHandlers([chase], [bankAccount])
    renderBanksPage()

    expect(await screen.findByText('Chase')).toBeInTheDocument()
    expect(screen.getByText('Healthy')).toBeInTheDocument()
    expect(screen.getByText(/2 accounts/)).toBeInTheDocument()
    expect(screen.getByText('Chase Checking')).toBeInTheDocument()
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

  it('shows accounts with no bank_id in a trailing "No bank" section', async () => {
    const unassigned = { ...bankAccount, id: 'a2', name: 'Cash Wallet', bank_id: null }
    setupBaseHandlers([chase], [bankAccount, unassigned])
    renderBanksPage()

    expect(await screen.findByText('No bank')).toBeInTheDocument()
    expect(screen.getByText('Cash Wallet')).toBeInTheDocument()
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

  it('navigates to the bank detail page when a bank is clicked', async () => {
    setupBaseHandlers([chase], [])
    server.use(http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: chase })))
    renderBanksPage()

    await userEvent.click(await screen.findByRole('link', { name: 'Chase' }))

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

  it('syncing a bank polls the job to completion and refreshes the last-synced time', async () => {
    let jobCallCount = 0
    let synced = false
    server.use(
      http.get('/api/v1/banks', () =>
        HttpResponse.json(
          banksResponse([{ ...chase, last_synced_at: synced ? '2026-02-01T00:00:00Z' : null }]),
        ),
      ),
      http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse([]))),
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json({ data: { id: 'job-1' } }, { status: 202 }),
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
  }, 8_000)

  it('a failed sync surfaces an error instead of a spinner that never resolves', async () => {
    setupBaseHandlers([chase], [])
    server.use(
      http.post('/api/v1/banks/b1/sync', () =>
        HttpResponse.json({ data: { id: 'job-2' } }, { status: 202 }),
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
  }, 8_000)

  it('linking a bank fetches a Link token, opens Plaid Link, and shows the new bank on success', async () => {
    let linked = false
    server.use(
      http.get('/api/v1/banks', () => HttpResponse.json(banksResponse(linked ? [chase] : []))),
      http.get('/api/v1/accounts', () => HttpResponse.json(accountsResponse([]))),
      http.post('/api/v1/plaid/link-token', () =>
        HttpResponse.json({
          data: { link_token: 'link-sandbox-abc', expiration: '2026-01-01T00:00:00Z' },
        }),
      ),
      http.post('/api/v1/plaid/exchange-token', async ({ request }) => {
        const body = (await request.json()) as { public_token: string }
        expect(body.public_token).toBe('public-sandbox-xyz')
        linked = true
        return HttpResponse.json({ data: chase })
      }),
    )
    renderBanksPage()

    expect(await screen.findByText('No banks yet.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Link a bank' }))

    await waitFor(() => expect(openLinkMock).toHaveBeenCalled())
    capturedOnSuccess?.('public-sandbox-xyz')

    expect(await screen.findByText('Chase')).toBeInTheDocument()
  })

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
