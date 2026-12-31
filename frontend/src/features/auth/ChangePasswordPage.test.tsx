import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/mocks/server'
import { ChangePasswordPage } from './ChangePasswordPage'

const baseUser = {
  id: 'u1',
  email: 'a@example.com',
  name: 'Ada',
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

function renderChangePasswordPage() {
  return renderWithProviders(
    <MemoryRouter initialEntries={['/settings/password']}>
      <Routes>
        <Route path="/settings/password" element={<ChangePasswordPage />} />
        <Route path="/" element={<p>Landed on home</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ChangePasswordPage', () => {
  it('navigates home on a successful change', async () => {
    mockMe()
    server.use(
      http.post('/api/v1/auth/change-password', () =>
        HttpResponse.json({ data: { success: true } }),
      ),
    )
    renderChangePasswordPage()

    await userEvent.type(await screen.findByLabelText('Current password'), 'old-password')
    await userEvent.type(screen.getByLabelText('New password'), 'new-password-123')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'new-password-123')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))

    expect(await screen.findByText('Landed on home')).toBeInTheDocument()
  })

  it('shows an error when the current password is wrong', async () => {
    mockMe()
    server.use(
      http.post('/api/v1/auth/change-password', () =>
        HttpResponse.json(
          { error: { code: 'invalid_credentials', message: 'Current password is incorrect.' } },
          { status: 401 },
        ),
      ),
    )
    renderChangePasswordPage()

    await userEvent.type(await screen.findByLabelText('Current password'), 'wrong-password')
    await userEvent.type(screen.getByLabelText('New password'), 'new-password-123')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'new-password-123')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect.')
  })

  it('rejects a mismatched confirmation without calling the API', async () => {
    mockMe()
    let called = false
    server.use(
      http.post('/api/v1/auth/change-password', () => {
        called = true
        return HttpResponse.json({ data: { success: true } })
      }),
    )
    renderChangePasswordPage()

    await userEvent.type(await screen.findByLabelText('Current password'), 'old-password')
    await userEvent.type(screen.getByLabelText('New password'), 'new-password-123')
    await userEvent.type(screen.getByLabelText('Confirm new password'), 'something-else')
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('do not match')
    expect(called).toBe(false)
  })

  it('shows a forced-change notice when must_change_password is set', async () => {
    mockMe({ ...baseUser, must_change_password: true })
    renderChangePasswordPage()

    expect(await screen.findByText('Password change required')).toBeInTheDocument()
  })
})
