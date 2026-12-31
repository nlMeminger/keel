import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { DashboardPage } from './DashboardPage'

const summary = {
  net_worth: '800.00',
  net_worth_delta: '50.00',
  this_month_inflow: '300.00',
  this_month_outflow: '50.00',
  recent_transactions: [
    {
      id: 't1',
      account_id: 'a1',
      category_id: null,
      merchant_id: null,
      amount: '-50.00',
      description: 'Groceries',
      notes: null,
      date: '2026-01-05',
      pending: false,
      is_transfer: false,
      paired_transaction_id: null,
      transfer_status: 'none',
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
    },
  ],
  budgets: [
    {
      id: 'b1',
      category_id: null,
      amount_limit: '500.00',
      period: 'monthly',
      start_date: '2026-01-01',
      spend_so_far: '50.00',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
  latest_credit_score: { value: '710.00', date: '2026-01-01', trend: 'up' },
}

const baseUser = {
  id: 'u1',
  email: 'dashboard@example.com',
  name: 'Dashboard Tester',
  timezone: 'UTC',
  role: 'user',
  status: 'active',
  must_change_password: false,
  dashboard_layout: null,
  created_at: '2026-01-01T00:00:00Z',
}

function mockMe(user: object = baseUser) {
  server.use(http.get('/api/v1/auth/me', () => HttpResponse.json({ data: user })))
}

describe('DashboardPage', () => {
  it('renders net worth, cash flow, budgets, recent transactions, and credit score', async () => {
    mockMe()
    server.use(http.get('/api/v1/dashboard/summary', () => HttpResponse.json({ data: summary })))
    renderWithProviders(<DashboardPage />)

    expect(await screen.findByText('$800.00')).toBeInTheDocument()
    expect(screen.getByText('+$50.00')).toBeInTheDocument()
    expect(screen.getByText('$300.00')).toBeInTheDocument()
    expect(screen.getByText('-$50.00')).toBeInTheDocument()
    expect(screen.getByText(/\$50\.00 of \$500\.00 spent/)).toBeInTheDocument()
    expect(screen.getByText('Groceries')).toBeInTheDocument()
    expect(screen.getByText('710.00')).toBeInTheDocument()
  })

  it('renders a sensible empty state for a brand-new user, not undefined/broken UI', async () => {
    mockMe()
    server.use(
      http.get('/api/v1/dashboard/summary', () =>
        HttpResponse.json({
          data: {
            net_worth: '0',
            net_worth_delta: '0',
            this_month_inflow: '0',
            this_month_outflow: '0',
            recent_transactions: [],
            budgets: [],
            latest_credit_score: null,
          },
        }),
      ),
    )
    renderWithProviders(<DashboardPage />)

    expect(await screen.findByText('No budgets yet.')).toBeInTheDocument()
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument()
    // No credit score recorded at all — its tile shouldn't appear even to customize.
    await userEvent.click(screen.getByRole('button', { name: 'Customize' }))
    expect(screen.queryByLabelText(/Latest credit score/)).not.toBeInTheDocument()
  })

  it('customize mode shows drag handles and a Done button', async () => {
    mockMe()
    server.use(http.get('/api/v1/dashboard/summary', () => HttpResponse.json({ data: summary })))
    renderWithProviders(<DashboardPage />)

    await screen.findByText('$800.00')
    expect(screen.queryByLabelText(/Drag Net worth/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Customize' }))

    expect(screen.getByLabelText('Drag Net worth')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })

  it('hiding a tile removes its content from the dashboard', async () => {
    mockMe()
    server.use(
      http.get('/api/v1/dashboard/summary', () => HttpResponse.json({ data: summary })),
      http.patch('/api/v1/auth/me', async ({ request }) => {
        const body = await request.json()
        return HttpResponse.json({ data: { ...baseUser, ...(body as object) } })
      }),
    )
    renderWithProviders(<DashboardPage />)

    await screen.findByText('$800.00')
    await userEvent.click(screen.getByRole('button', { name: 'Customize' }))
    await userEvent.click(screen.getByLabelText('Hide Net worth'))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))

    await waitFor(() => expect(screen.queryByText('$800.00')).not.toBeInTheDocument())
  })

  it('reordering tiles with the keyboard persists the new order', async () => {
    mockMe()
    let savedLayout: unknown = null
    server.use(
      http.get('/api/v1/dashboard/summary', () => HttpResponse.json({ data: summary })),
      http.patch('/api/v1/auth/me', async ({ request }) => {
        const body = (await request.json()) as { dashboard_layout: unknown }
        savedLayout = body.dashboard_layout
        return HttpResponse.json({ data: { ...baseUser, dashboard_layout: savedLayout } })
      }),
    )
    renderWithProviders(<DashboardPage />)

    await screen.findByText('$800.00')
    await userEvent.click(screen.getByRole('button', { name: 'Customize' }))

    // jsdom reports every element's layout rect as all-zero, which gives dnd-kit's keyboard
    // coordinate getter nothing to compute a direction from — lay the tiles out in a
    // predictable left-to-right row so "move right" resolves to an actual neighbor.
    const tiles = document.querySelectorAll('[data-testid^="dashboard-tile-"]')
    tiles.forEach((tile, index) => {
      vi.spyOn(tile, 'getBoundingClientRect').mockReturnValue({
        x: index * 260,
        y: 0,
        width: 240,
        height: 100,
        top: 0,
        left: index * 260,
        right: index * 260 + 240,
        bottom: 100,
        toJSON: () => {},
      })
    })

    const handle = screen.getByLabelText('Drag Net worth')
    handle.focus()
    await userEvent.keyboard('[Space]')
    await userEvent.keyboard('[ArrowRight]')
    await userEvent.keyboard('[Space]')
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))

    await waitFor(() => expect(savedLayout).not.toBeNull())
    const ids = (savedLayout as { id: string }[]).map((t) => t.id)
    expect(ids[0]).not.toBe('net_worth')
    expect(ids).toContain('net_worth')
  })

  it('selecting a layout preset applies and persists it immediately', async () => {
    mockMe()
    let savedLayout: unknown = null
    server.use(
      http.get('/api/v1/dashboard/summary', () => HttpResponse.json({ data: summary })),
      http.patch('/api/v1/auth/me', async ({ request }) => {
        const body = (await request.json()) as { dashboard_layout: unknown }
        savedLayout = body.dashboard_layout
        return HttpResponse.json({ data: { ...baseUser, dashboard_layout: savedLayout } })
      }),
    )
    renderWithProviders(<DashboardPage />)

    await screen.findByText('$800.00')
    await userEvent.click(screen.getByRole('button', { name: 'Customize' }))
    await userEvent.click(screen.getByRole('button', { name: 'Layout' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Minimal' }))

    await waitFor(() => expect(savedLayout).not.toBeNull())
    const minimal = savedLayout as { id: string; visible: boolean }[]
    expect(minimal.find((t) => t.id === 'recent_transactions')?.visible).toBe(false)
  })
})
