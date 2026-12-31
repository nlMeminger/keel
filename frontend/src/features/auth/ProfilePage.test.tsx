import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { ProfilePage } from './ProfilePage'

const user = { id: 'u1', email: 'ada@example.com', username: null, name: 'Ada' }

function mockMe(username: string | null) {
  server.use(http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { ...user, username } })))
}

describe('ProfilePage', () => {
  it('sets a username and shows it as it was stored', async () => {
    mockMe(null)
    let body: unknown
    server.use(
      http.patch('/api/v1/auth/me', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ data: { ...user, username: 'ada' } })
      }),
    )
    renderWithProviders(<ProfilePage />)

    const field = await screen.findByLabelText('Username')
    expect(field).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(field, 'Ada')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Username saved.')
    expect(body).toEqual({ username: 'Ada' })
    expect(field).toHaveValue('ada')
  })

  it('shows the current username and an error when the new one is taken', async () => {
    mockMe('ada')
    server.use(
      http.patch('/api/v1/auth/me', () =>
        HttpResponse.json(
          { error: { code: 'username_taken', message: 'This username is already taken.' } },
          { status: 409 },
        ),
      ),
    )
    renderWithProviders(<ProfilePage />)

    const field = await screen.findByLabelText('Username')
    expect(field).toHaveValue('ada')
    await userEvent.clear(field)
    await userEvent.type(field, 'grace')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('already taken')
    expect(field).toHaveValue('grace')
  })

  it('shows an error when the profile fails to load', async () => {
    server.use(
      http.get('/api/v1/auth/me', () =>
        HttpResponse.json({ error: { code: 'x', message: 'x' } }, { status: 500 }),
      ),
    )
    renderWithProviders(<ProfilePage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load your profile.')
  })
})
