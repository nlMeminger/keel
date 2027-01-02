import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import type { AccountMatchOptions, Bank } from './api'
import { BankDetailPage } from './BankDetailPage'
import { BanksPage } from './BanksPage'

// Stands in for Plaid's own window (see BanksPage.test.tsx). Opening it with a token counts as
// the user finishing in it, unless `plaid.finishes` is off.
const plaid = { finishes: true, openedWith: [] as string[] }
vi.mock('react-plaid-link', async () => {
  const { useCallback, useRef } = await import('react')
  return {
    usePlaidLink: (opts: { token: string; onSuccess: (publicToken: string) => void }) => {
      const latest = useRef(opts)
      latest.current = opts
      const open = useCallback(() => {
        plaid.openedWith.push(latest.current.token)
        if (plaid.finishes) latest.current.onSuccess('public-token')
      }, [])
      return { open, ready: opts.token !== '' }
    },
  }
})

const bank: Bank = {
  id: 'b1',
  is_plaid_linked: true,
  name: null,
  institution_id: 'ins_1',
  institution_name: 'Chase',
  health: 'healthy',
  last_synced_at: '2026-01-01T00:00:00Z',
  account_count: 1,
  needs_account_match: false,
  created_at: '2026-01-01T00:00:00Z',
}

const account = (id: string, name: string, account_type = 'checking') => ({
  id,
  name,
  account_type,
  balance: '100.00',
})
const previous = (id: string, name: string, account_type = 'checking') => ({
  ...account(id, name, account_type),
  inactive_since: '2026-05-06',
  transaction_count: 214,
})
const nothingToMatch: AccountMatchOptions = {
  accounts: [account('a1', 'Everyday')],
  previous_accounts: [previous('p1', 'Brokerage', 'investment')],
}

const calls: { path: string; body: unknown }[] = []
const page = (data: object[]) => ({
  data,
  pagination: { page: 1, page_size: 25, total_count: data.length, total_pages: 1 },
})

/** A backend with one bank. Reconnecting makes it healthy and matching settles the question, as
 * the real one does; every write is recorded in `calls`. */
function serve(initial: Partial<Bank>, options = nothingToMatch, linked = true) {
  let banks = linked ? [{ ...bank, ...initial }] : []
  const record = (path: string, answer: () => object) =>
    http.post(`/api/v1${path}`, async ({ request }) => {
      const text = await request.text()
      calls.push({ path, body: text === '' ? null : JSON.parse(text) })
      return HttpResponse.json({ data: answer() })
    })
  const update = (change: Partial<Bank>) => () => {
    banks = [{ ...bank, ...initial, ...change }]
    return banks[0]
  }
  const linkToken = () => ({ link_token: 'link-token', expiration: '2026-01-01T00:00:00Z' })
  server.use(
    http.get('/api/v1/banks', () => HttpResponse.json(page(banks))),
    http.get('/api/v1/banks/b1', () => HttpResponse.json({ data: banks[0] })),
    http.get('/api/v1/accounts', () => HttpResponse.json(page([]))),
    http.get('/api/v1/banks/b1/account-matches', () => HttpResponse.json({ data: options })),
    http.get('/api/v1/sync/jobs/j1', () =>
      HttpResponse.json({ data: { id: 'j1', status: 'succeeded', error: null } }),
    ),
    record('/plaid/link-token', linkToken),
    record('/plaid/link-token/update', linkToken),
    record('/plaid/exchange-token', () => ({ ...update({})(), sync_job_id: null })),
    record('/banks/b1/health-check', update({ health: 'healthy' })),
    record('/banks/b1/account-matches', update({ needs_account_match: false })),
    record('/banks/b1/sync', () => ({ job_id: 'j1' })),
  )
}

function open(path: string) {
  renderWithProviders(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/banks" element={<BanksPage />} />
        <Route path="/banks/:bankId" element={<BankDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const paths = () => calls.map((call) => call.path)

beforeEach(() => {
  sessionStorage.clear()
  calls.length = 0
  plaid.finishes = true
  plaid.openedWith = []
})

describe.each(['/banks', '/banks/b1'])('reconnecting a bank on %s', (path) => {
  it('logs in again, checks the health and syncs, without linking a second bank', async () => {
    serve({ health: 'needs_reauth' })
    open(path)

    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))

    expect(await screen.findByText('Healthy')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
    expect(paths()).toEqual([
      '/plaid/link-token/update',
      '/banks/b1/health-check',
      '/banks/b1/sync',
    ])
    expect(calls[0].body).toEqual({ bank_id: 'b1' })
  })

  it('offers it only to a bank that needs it', async () => {
    serve({ health: 'error' })
    open(path)
    expect(await screen.findByText('Error')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
  })
})

describe.each(['/banks', '/banks/b1'])('a bank whose connection is gone on %s', (path) => {
  it('says to unlink and link it again, and offers no Reconnect', async () => {
    serve({ health: 'needs_relink' })
    open(path)
    expect(await screen.findByText('Needs relinking')).toBeInTheDocument()
    expect(screen.getByText(/Unlink it, then use "Link a bank"/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
  })

  it('says why unlinking failed', async () => {
    serve({ health: 'needs_relink' })
    server.use(
      http.delete('/api/v1/banks/b1', () =>
        HttpResponse.json(
          { error: { code: 'plaid_error', message: 'Plaid is down.' } },
          { status: 502 },
        ),
      ),
    )
    open(path)
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink' }))
    expect(await screen.findByText('Could not unlink: Plaid is down.')).toBeInTheDocument()
  })
})

it('changes nothing when Plaid is closed before logging in', async () => {
  plaid.finishes = false
  serve({ health: 'needs_reauth' })
  open('/banks/b1')
  await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
  await waitFor(() => expect(plaid.openedWith).toEqual(['link-token']))
  expect(paths()).toEqual(['/plaid/link-token/update'])
  expect(screen.getByText('Needs reauth')).toBeInTheDocument()
})

it('says why reconnecting could not start', async () => {
  serve({ health: 'needs_reauth' })
  server.use(
    http.post('/api/v1/plaid/link-token/update', () =>
      HttpResponse.json(
        { error: { code: 'plaid_disabled', message: 'Plaid access is off.' } },
        { status: 403 },
      ),
    ),
  )
  open('/banks/b1')
  await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Plaid access is off.')
})

describe('matching accounts to earlier ones', () => {
  const options: AccountMatchOptions = {
    accounts: [
      account('a1', 'Everyday'),
      account('a2', 'Renamed'),
      account('a3', 'Brokerage', 'investment'),
    ],
    previous_accounts: [previous('p1', 'Everyday'), previous('p2', 'Joint')],
  }

  it('asks right after linking, starts on the same name, and syncs once answered', async () => {
    serve({ needs_account_match: true }, options, false)
    open('/banks')
    await userEvent.click(await screen.findByRole('button', { name: 'Link a bank' }))

    const dialog = await screen.findByRole('dialog')
    const everyday = await within(dialog).findByLabelText('Everyday')
    const renamed = within(dialog).getByLabelText('Renamed')
    expect(everyday).toHaveValue('p1')
    expect(renamed).toHaveValue('')
    // Nothing earlier fits it, so there is nothing to ask.
    expect(within(dialog).queryByLabelText('Brokerage')).not.toBeInTheDocument()
    // Taken by the other account.
    expect(within(renamed).getByRole('option', { name: /^Everyday/ })).toBeDisabled()

    await userEvent.selectOptions(renamed, 'p2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(paths().at(-1)).toBe('/banks/b1/sync'))
    expect(calls.find((call) => call.path.endsWith('account-matches'))?.body).toEqual({
      matches: [
        { account_id: 'a1', previous_account_id: 'p1' },
        { account_id: 'a2', previous_account_id: 'p2' },
        { account_id: 'a3', previous_account_id: null },
      ],
    })
    await waitFor(() =>
      expect(screen.queryByText('Did you have these accounts before?')).not.toBeInTheDocument(),
    )
  })

  it('keeps asking until it is answered, without opening by itself again', async () => {
    serve({ needs_account_match: true }, options)
    open('/banks')
    expect(await screen.findByRole('button', { name: 'Review accounts' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('can match a bank that was relinked earlier, from its own page', async () => {
    serve({}, options)
    open('/banks/b1')
    await userEvent.click(await screen.findByRole('button', { name: 'Match to earlier accounts' }))
    await userEvent.selectOptions(await screen.findByLabelText('Renamed'), 'new')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(paths()).toEqual(['/banks/b1/account-matches', '/banks/b1/sync']))
  })

  it('offers nothing when no earlier account fits', async () => {
    serve({})
    open('/banks/b1')
    expect(await screen.findByText('No accounts pulled for this bank yet.')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Match to earlier accounts' }),
    ).not.toBeInTheDocument()
  })
})
