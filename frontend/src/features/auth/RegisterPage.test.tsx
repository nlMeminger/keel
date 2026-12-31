import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { RegisterPage } from './RegisterPage'

function renderRegisterPage() {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/register']}>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/login" element={<p>Landed on login</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('RegisterPage', () => {
  it('navigates to login on successful registration', async () => {
    server.use(
      http.post('/api/v1/auth/register', () =>
        HttpResponse.json(
          {
            data: {
              id: 'u1',
              email: 'new@example.com',
              username: null,
              name: 'New',
              timezone: 'UTC',
              role: 'user',
              status: 'active',
              must_change_password: false,
              created_at: '2026-01-01T00:00:00Z',
            },
          },
          { status: 201 },
        ),
      ),
    )
    renderRegisterPage()

    await userEvent.type(screen.getByLabelText('Name'), 'New User')
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct-password')
    await userEvent.click(screen.getByRole('button', { name: 'Register' }))

    expect(await screen.findByText('Landed on login')).toBeInTheDocument()
  })

  it('shows an error message when the email is already taken', async () => {
    server.use(
      http.post('/api/v1/auth/register', () =>
        HttpResponse.json(
          { error: { code: 'email_taken', message: 'An account with this email already exists.' } },
          { status: 409 },
        ),
      ),
    )
    renderRegisterPage()

    await userEvent.type(screen.getByLabelText('Name'), 'New User')
    await userEvent.type(screen.getByLabelText('Email'), 'dupe@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct-password')
    await userEvent.click(screen.getByRole('button', { name: 'Register' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('already exists')
  })

  // Fills in the required fields, then the username, and submits. Returns the bodies sent.
  async function registerWithUsername(username: string) {
    const bodies: unknown[] = []
    server.use(
      http.post('/api/v1/auth/register', async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ data: { id: 'u1' } }, { status: 201 })
      }),
    )
    renderRegisterPage()
    await userEvent.type(screen.getByLabelText('Name'), 'New User')
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'correct-password')
    if (username) await userEvent.type(screen.getByLabelText('Username (optional)'), username)
    await userEvent.click(screen.getByRole('button', { name: 'Register' }))
    return bodies
  }

  it.each([
    ['new.user ', 'new.user'],
    ['', null],
  ])('registers with username %j sent as %j', async (typed, sent) => {
    const bodies = await registerWithUsername(typed)
    expect(await screen.findByText('Landed on login')).toBeInTheDocument()
    expect(bodies).toEqual([
      { email: 'new@example.com', password: 'correct-password', name: 'New User', username: sent },
    ])
  })

  it.each(['ab', 'new@user', '.new'])('does not submit the invalid username %j', async (typed) => {
    const bodies = await registerWithUsername(typed)
    expect(screen.getByLabelText('Username (optional)')).toBeInvalid()
    expect(bodies).toEqual([])
  })
})
