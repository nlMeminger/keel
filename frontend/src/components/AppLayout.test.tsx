import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../test/render'
import { server } from '../test/mocks/server'
import { AppLayout } from './AppLayout'

/** Renders the layout at a URL, with an empty page inside it. */
function renderLayout({ path = '/', role = 'user', unread = 0 } = {}) {
  server.use(
    http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { name: 'Ada', role } })),
    http.get('/api/v1/notifications', ({ request }) => {
      // The marker is only right if the layout asks for unread notifications, not all of them.
      expect(new URL(request.url).searchParams.get('unread_only')).toBe('true')
      return HttpResponse.json({ data: Array.from({ length: unread }, (_, id) => ({ id })) })
    }),
  )
  renderWithProviders(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="*" element={null} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('AppLayout header', () => {
  it('marks the bell when there are unread notifications', async () => {
    renderLayout({ unread: 2 })
    expect(await screen.findByRole('link', { name: 'Notifications (unread)' })).toHaveAttribute(
      'href',
      '/notifications',
    )
    expect(document.querySelector('.mantine-Indicator-indicator')).toBeInTheDocument()
  })

  it('leaves the bell unmarked when everything is read', async () => {
    renderLayout()
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    // The name comes from the API, so by now the layout's requests have been answered.
    await screen.findByText('Ada')
    expect(screen.getByRole('link', { name: 'Notifications', hidden: true })).toBeInTheDocument()
    expect(document.querySelector('.mantine-Indicator-indicator')).not.toBeInTheDocument()
  })

  it('keeps the account pages in the account menu', async () => {
    renderLayout()
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    // hidden: jsdom does no layout, so Mantine thinks the button is off screen and hides the menu.
    expect(await screen.findByRole('menuitem', { name: 'Sessions', hidden: true })).toHaveAttribute(
      'href',
      '/settings/sessions',
    )
    expect(screen.getByRole('menuitem', { name: 'Change password', hidden: true })).toHaveAttribute(
      'href',
      '/settings/password',
    )
    expect(screen.getByRole('menuitem', { name: 'Log out', hidden: true })).toBeInTheDocument()
  })
})
