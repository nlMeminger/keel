import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { AssetsPage } from './AssetsPage'

function renderAssetsPage() {
  return renderWithProviders(<AssetsPage />)
}

function pageOf(items: object[]) {
  return {
    data: items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  }
}

const asset = {
  id: 'as1',
  name: 'Family car',
  asset_type: 'vehicle',
  current_value: '18000.00',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

describe('AssetsPage', () => {
  it('lists assets', async () => {
    server.use(http.get('/api/v1/assets', () => HttpResponse.json(pageOf([asset]))))
    renderAssetsPage()

    expect(await screen.findByText(/Family car/)).toBeInTheDocument()
    expect(screen.getByText('$18,000.00')).toBeInTheDocument()
  })

  it('creates an asset', async () => {
    let created = false
    server.use(
      http.get('/api/v1/assets', () => HttpResponse.json(pageOf(created ? [asset] : []))),
      http.post('/api/v1/assets', () => {
        created = true
        return HttpResponse.json({ data: asset }, { status: 201 })
      }),
    )
    renderAssetsPage()

    await waitFor(() => expect(screen.queryByText(/Loading assets/)).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Add asset' }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Family car')
    await userEvent.type(screen.getByLabelText(/Type/), 'vehicle')
    await userEvent.type(screen.getByLabelText('Current value'), '18000')
    await userEvent.click(screen.getByRole('button', { name: 'Create asset' }))

    expect(await screen.findByText(/Family car/)).toBeInTheDocument()
  })

  it('updates an asset value', async () => {
    let updated = false
    server.use(
      http.get('/api/v1/assets', () =>
        HttpResponse.json(pageOf([updated ? { ...asset, current_value: '19000.00' } : asset])),
      ),
      http.patch('/api/v1/assets/as1', async ({ request }) => {
        expect(await request.json()).toEqual({ current_value: '19000' })
        updated = true
        return HttpResponse.json({ data: { ...asset, current_value: '19000.00' } })
      }),
    )
    renderAssetsPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    const input = screen.getByDisplayValue('$18,000.00')
    await userEvent.clear(input)
    await userEvent.type(input, '19000')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('$19,000.00')).toBeInTheDocument()
  })

  it('deletes an asset', async () => {
    let deleted = false
    server.use(
      http.get('/api/v1/assets', () => HttpResponse.json(pageOf(deleted ? [] : [asset]))),
      http.delete('/api/v1/assets/as1', () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderAssetsPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText(/Family car/)).not.toBeInTheDocument())
  })

  it('editing starts from the value on screen, and saving it unchanged sends nothing', async () => {
    let value = '18000.00'
    let saves = 0
    server.use(
      http.get('/api/v1/assets', () =>
        HttpResponse.json(pageOf([{ ...asset, current_value: value }])),
      ),
      http.patch('/api/v1/assets/as1', () => {
        saves++
        return HttpResponse.json({ data: asset })
      }),
    )
    const { queryClient } = renderAssetsPage()

    await screen.findByText('$18,000.00')
    value = '17000.00'
    await queryClient.invalidateQueries()
    await screen.findByText('$17,000.00')
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Current value')).toHaveValue('$17,000.00')

    // The value changes again while the form is open.
    value = '16000.00'
    await queryClient.invalidateQueries()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('$16,000.00')).toBeInTheDocument()
    expect(saves).toBe(0)
  })

  it('shows why a save was refused, and not again on the next edit', async () => {
    server.use(
      http.get('/api/v1/assets', () => HttpResponse.json(pageOf([asset]))),
      http.patch('/api/v1/assets/as1', () =>
        HttpResponse.json(
          { error: { code: 'invalid', message: 'That value is not valid.' } },
          { status: 422 },
        ),
      ),
    )
    renderAssetsPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await userEvent.type(screen.getByLabelText('Current value'), '{Backspace}1')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That value is not valid.')

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Current value')).toHaveValue('$18,000.00')
  })
})
