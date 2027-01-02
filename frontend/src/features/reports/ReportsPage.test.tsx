import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { ReportsPage } from './ReportsPage'

function pageOf(items: object[]) {
  return {
    data: items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  }
}

function mockAllReports() {
  server.use(
    http.get('/api/v1/reports/net-worth-history', () =>
      HttpResponse.json(pageOf([{ date: '2026-01-31', net_worth: '5800.00' }])),
    ),
    http.get('/api/v1/reports/cash-flow', () =>
      HttpResponse.json(
        pageOf([
          {
            period_start: '2026-01-01',
            period_end: '2026-01-31',
            inflow: '1000.00',
            outflow: '200.00',
          },
        ]),
      ),
    ),
    http.get('/api/v1/reports/spending-by-category', () =>
      HttpResponse.json(
        pageOf([{ category_id: 'c1', category_name: 'Groceries', total: '60.00' }]),
      ),
    ),
    http.get('/api/v1/reports/credit-health', () =>
      HttpResponse.json({
        data: {
          accounts: [
            {
              account_id: 'a1',
              name: 'Rewards card',
              balance: '250.00',
              credit_limit: '1000.0',
              utilization: '0.25',
            },
          ],
          overall_utilization: '0.25',
          credit_score_history: [{ date: '2026-01-31', value: '700.00' }],
        },
      }),
    ),
    http.get('/api/v1/reports/investments', () =>
      HttpResponse.json(
        pageOf([
          {
            id: 'h1',
            account_id: 'a2',
            symbol: 'VTI',
            name: 'Vanguard Total Market',
            quantity: '10',
            cost_basis: '2000.00',
            current_value: '2500.00',
            gain_loss: '500.00',
            source: 'manual',
          },
        ]),
      ),
    ),
  )
}

describe('ReportsPage', () => {
  it('renders real data for every report section', async () => {
    mockAllReports()
    renderWithProviders(<ReportsPage />)

    expect(await screen.findByText('$5,800.00')).toBeInTheDocument()
    expect(screen.getAllByText('$1,000.00')).toHaveLength(3) // Inflow, its total and the card's credit limit
    expect(screen.getByText('Groceries')).toBeInTheDocument()
    expect(screen.getByText('Rewards card')).toBeInTheDocument()
    expect(screen.getByText('25%')).toBeInTheDocument()
    expect(screen.getByText('VTI')).toBeInTheDocument()
    expect(screen.getByText('$500.00')).toBeInTheDocument()
  })

  it('shows a dash for cost and gain when the cost is unknown', async () => {
    mockAllReports()
    server.use(
      http.get('/api/v1/reports/investments', () =>
        HttpResponse.json(
          pageOf([
            {
              id: 'h1',
              account_id: 'a2',
              symbol: 'CASH',
              name: 'US Dollar',
              quantity: '500',
              cost_basis: null,
              current_value: '500.00',
              gain_loss: null,
              source: 'plaid',
            },
          ]),
        ),
      ),
    )
    renderWithProviders(<ReportsPage />)

    const row = (await screen.findByText('CASH')).closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells.map((cell) => cell.textContent)).toEqual(['CASH', '500', '—', '$500.00', '—'])
  })

  it('shows a dash for a card without a credit limit', async () => {
    mockAllReports()
    server.use(
      http.get('/api/v1/reports/credit-health', () =>
        HttpResponse.json({
          data: {
            accounts: [
              {
                account_id: 'a1',
                name: 'Charge card',
                balance: '250.00',
                credit_limit: null,
                utilization: null,
              },
            ],
            overall_utilization: null,
            credit_score_history: [],
          },
        }),
      ),
    )
    renderWithProviders(<ReportsPage />)

    const row = (await screen.findByText('Charge card')).closest('tr')!
    const cells = within(row).getAllByRole('cell')
    expect(cells.map((cell) => cell.textContent)).toEqual(['Charge card', '$250.00', '—', '—'])
  })

  it('keeps the other sections when one fails, and loads it on a retry', async () => {
    mockAllReports()
    server.use(
      http.get('/api/v1/reports/credit-health', () => new HttpResponse(null, { status: 500 }), {
        once: true,
      }),
    )
    renderWithProviders(<ReportsPage />)

    expect(await screen.findByText('Failed to load credit health.')).toBeInTheDocument()
    expect(await screen.findByText('$5,800.00')).toBeInTheDocument()
    expect(await screen.findByText('Groceries')).toBeInTheDocument()
    expect(await screen.findByText('VTI')).toBeInTheDocument()
    expect(screen.getAllByRole('alert')).toHaveLength(1)

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Rewards card')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks every dated report for the chosen period', async () => {
    mockAllReports()
    // The latest query string each report was asked for.
    const asked: Record<string, string> = {}
    server.events.on('request:start', ({ request }) => {
      const url = new URL(request.url)
      asked[url.pathname.replace('/api/v1/reports/', '')] = url.search
    })
    renderWithProviders(<ReportsPage />)
    const picker = screen.getByLabelText('Time period')
    expect(picker).toHaveDisplayValue('This month')

    await userEvent.selectOptions(picker, 'Last year')
    const year = new Date().getFullYear() - 1
    const dates = `?date_from=${year}-01-01&date_to=${year}-12-31`
    await waitFor(() =>
      expect(asked).toEqual({
        'net-worth-history': `${dates}&granularity=month`,
        'cash-flow': `${dates}&granularity=month`,
        'spending-by-category': dates,
        'credit-health': `${dates}&granularity=month`,
        investments: '',
      }),
    )

    await userEvent.selectOptions(picker, 'Custom range')
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-02-03' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-05' } })
    const custom = '?date_from=2026-02-03&date_to=2026-02-05'
    await waitFor(() => expect(asked['cash-flow']).toBe(`${custom}&granularity=day`))

    // Dates the wrong way round are explained, and the last good range stays on screen.
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-02-01' } })
    expect(screen.getByText('Pick a start date on or before the end date.')).toBeInTheDocument()
    expect(screen.getByText(/^Showing 2026-02-03 to 2026-02-05/)).toBeInTheDocument()
    expect(asked['cash-flow']).toBe(`${custom}&granularity=day`)
    server.events.removeAllListeners()
  })

  it('adds up the inflow and outflow of every row', async () => {
    mockAllReports()
    const day = (date: string, inflow: string, outflow: string) => ({
      period_start: date,
      period_end: date,
      inflow,
      outflow,
    })
    server.use(
      http.get('/api/v1/reports/cash-flow', () =>
        HttpResponse.json(
          pageOf([day('2026-01-01', '100.10', '5.00'), day('2026-01-02', '0.20', '7.50')]),
        ),
      ),
    )
    renderWithProviders(<ReportsPage />)

    const total = (await screen.findByText('Total')).closest('tr')!
    expect(total).toHaveTextContent('Total$100.30$12.50')
    expect(screen.getByRole('cell', { name: '2026-01-02' })).toBeInTheDocument()
  })

  it('renders empty states for a brand-new user without erroring', async () => {
    server.use(
      http.get('/api/v1/reports/net-worth-history', () => HttpResponse.json(pageOf([]))),
      http.get('/api/v1/reports/cash-flow', () => HttpResponse.json(pageOf([]))),
      http.get('/api/v1/reports/spending-by-category', () => HttpResponse.json(pageOf([]))),
      http.get('/api/v1/reports/credit-health', () =>
        HttpResponse.json({
          data: { accounts: [], overall_utilization: null, credit_score_history: [] },
        }),
      ),
      http.get('/api/v1/reports/investments', () => HttpResponse.json(pageOf([]))),
    )
    renderWithProviders(<ReportsPage />)

    expect(await screen.findByText('No history in this period.')).toBeInTheDocument()
    expect(screen.getByText('No activity in this period.')).toBeInTheDocument()
    expect(screen.getByText('No spending in this period.')).toBeInTheDocument()
    expect(screen.getByText('No credit card accounts yet.')).toBeInTheDocument()
    expect(screen.getByText('No holdings yet.')).toBeInTheDocument()
  })
})
