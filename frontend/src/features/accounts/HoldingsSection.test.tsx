import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/mocks/server'
import { renderWithProviders } from '../../test/render'
import { HoldingsSection } from './HoldingsSection'

function holding(symbol: string, costBasis: string | null) {
  return {
    id: symbol,
    account_id: 'a1',
    security_id: symbol,
    symbol,
    name: symbol,
    quantity: '5',
    cost_basis: costBasis,
    current_value: '500.00',
    source: 'plaid',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

describe('HoldingsSection', () => {
  it('says the cost basis is unknown when there is none, and shows it otherwise', async () => {
    server.use(
      http.get('/api/v1/accounts/a1/holdings', () =>
        HttpResponse.json({
          data: [holding('CASH', null), holding('VTI', '400.00')],
          pagination: { page: 1, page_size: 25, total_count: 2, total_pages: 1 },
        }),
      ),
    )
    renderWithProviders(<HoldingsSection accountId="a1" isLinked={false} />)

    expect(await screen.findByText(/CASH — 5 units, cost basis unknown/)).toBeInTheDocument()
    expect(
      screen.getByText(/VTI — 5 units, cost basis \$400\.00 \(current value \$500\.00\)/),
    ).toBeInTheDocument()
  })

  it('has no Add holding form for a bank-linked account', async () => {
    server.use(
      http.get('/api/v1/accounts/a1/holdings', () =>
        HttpResponse.json({
          data: [holding('VTI', '400.00')],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        }),
      ),
    )
    renderWithProviders(<HoldingsSection accountId="a1" isLinked />)

    expect(await screen.findByText(/VTI — 5 units/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add holding' })).not.toBeInTheDocument()
    expect(screen.getByText('These holdings come from your bank.')).toBeInTheDocument()
  })

  it('sets the value of a manual holding from a field that shows $ and commas', async () => {
    let currentValue = '500.00'
    server.use(
      http.get('/api/v1/accounts/a1/holdings', () =>
        HttpResponse.json({
          data: [{ ...holding('VTI', '400.00'), source: 'manual', current_value: currentValue }],
          pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
        }),
      ),
      http.patch('/api/v1/accounts/a1/holdings/VTI', async ({ request }) => {
        const body = (await request.json()) as { current_value: string }
        expect(body).toEqual({ current_value: '1200.5' })
        currentValue = '1200.50'
        return HttpResponse.json({
          data: { ...holding('VTI', '400.00'), current_value: '1200.50' },
        })
      }),
    )
    renderWithProviders(<HoldingsSection accountId="a1" isLinked={false} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Set value' }))
    const input = screen.getByLabelText('Current value of VTI')
    expect(input).toHaveValue('$500.00')
    await userEvent.clear(input)
    await userEvent.type(input, '$1,200.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText(/current value \$1,200\.50/)).toBeInTheDocument()
    expect(input).not.toBeInTheDocument()
  })
})
