import { screen } from '@testing-library/react'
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
    renderWithProviders(<HoldingsSection accountId="a1" />)

    expect(await screen.findByText(/CASH — 5 units, cost basis unknown/)).toBeInTheDocument()
    expect(
      screen.getByText(/VTI — 5 units, cost basis \$400\.00 \(current value \$500\.00\)/),
    ).toBeInTheDocument()
  })
})
