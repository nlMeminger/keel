import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { AuthStatusContext } from '../features/auth/auth-status-context'
import { renderWithProviders } from '../test/render'
import { server } from '../test/mocks/server'
import { ProtectedRoute } from './ProtectedRoute'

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

function mockMe(user: object) {
  server.use(http.get('/api/v1/auth/me', () => HttpResponse.json({ data: user })))
}

function renderProtected(initialPath: string) {
  return renderWithProviders(
    <AuthStatusContext.Provider value="authenticated">
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<p>Dashboard</p>} />
            <Route path="/settings/password" element={<p>Change password page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </AuthStatusContext.Provider>,
  )
}

describe('ProtectedRoute', () => {
  it('redirects to the change-password page when must_change_password is set', async () => {
    mockMe({ ...baseUser, must_change_password: true })
    renderProtected('/')

    expect(await screen.findByText('Change password page')).toBeInTheDocument()
  })

  it('does not redirect once must_change_password is false', async () => {
    mockMe(baseUser)
    renderProtected('/')

    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })

  it('does not redirect away from the change-password page itself', async () => {
    mockMe({ ...baseUser, must_change_password: true })
    renderProtected('/settings/password')

    expect(await screen.findByText('Change password page')).toBeInTheDocument()
  })
})
