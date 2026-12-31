import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    expect(screen.getByRole('menuitem', { name: 'Profile', hidden: true })).toHaveAttribute(
      'href',
      '/settings/profile',
    )
    expect(screen.getByRole('menuitem', { name: 'Change password', hidden: true })).toHaveAttribute(
      'href',
      '/settings/password',
    )
    expect(screen.getByRole('menuitem', { name: 'Log out', hidden: true })).toBeInTheDocument()
  })
})

/** The links the menu shows right now, leaving out those inside collapsed groups. */
function visibleLinks() {
  return within(screen.getByRole('navigation'))
    .queryAllByRole('link')
    .map((link) => link.textContent)
}

function group(name: string) {
  return screen.getByRole('button', { name })
}

/** Makes every min-width media query match, as on a wide screen. jsdom matches none. */
function mockWideScreen() {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query.includes('min-width'),
  }))
}

describe('AppLayout navigation', () => {
  afterEach(() => vi.restoreAllMocks())

  it('starts with the groups collapsed on a page outside them', () => {
    renderLayout()
    expect(visibleLinks()).toEqual(['Dashboard', 'Reports'])
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
    for (const name of ['Accounts', 'Transactions', 'Planning']) {
      expect(group(name)).toHaveAttribute('aria-expanded', 'false')
    }
  })

  it.each([
    ['/accounts/a1', 'Accounts', 'Accounts'],
    ['/banks/b1', 'Accounts', 'Banks'],
    ['/recurring-transactions', 'Transactions', 'Recurring'],
    ['/goals', 'Planning', 'Goals'],
  ])('opens the group and highlights the link for %s', (path, groupName, linkName) => {
    renderLayout({ path })
    expect(group(groupName)).toHaveAttribute('aria-expanded', 'true')
    const current = screen.getAllByRole('link').filter((link) => link.ariaCurrent === 'page')
    expect(current.map((link) => link.textContent)).toEqual([linkName])
  })

  it('highlights a collapsed group that holds the current page', async () => {
    renderLayout({ path: '/banks' })
    expect(group('Accounts')).not.toHaveAttribute('data-active')
    await userEvent.click(group('Accounts'))
    expect(group('Accounts')).toHaveAttribute('aria-expanded', 'false')
    expect(group('Accounts')).toHaveAttribute('data-active')
  })

  it('shows the Admin group to admins', async () => {
    renderLayout({ role: 'admin' })
    await userEvent.click(await screen.findByRole('button', { name: 'Admin' }))
    await waitFor(() =>
      expect(visibleLinks()).toEqual(['Dashboard', 'Reports', 'Users', 'Audit log']),
    )
  })

  it('hides the Admin group from everyone else', async () => {
    renderLayout()
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    // Once the name is here, so is the role.
    await screen.findByText('Ada')
    expect(screen.queryByText('Admin')).not.toBeInTheDocument()
  })

  it('expands and collapses a group from the keyboard', async () => {
    renderLayout()
    group('Planning').focus()
    await userEvent.keyboard('{Enter}')
    expect(group('Planning')).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard(' ')
    expect(group('Planning')).toHaveAttribute('aria-expanded', 'false')
  })

  it('on a phone, closes the menu for a page but not for a group', async () => {
    renderLayout()
    const burger = screen.getByRole('button', { name: 'Navigation menu' })
    await userEvent.click(burger)
    await userEvent.click(group('Planning'))
    expect(burger).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(await screen.findByRole('link', { name: 'Budgets' }))
    expect(burger).toHaveAttribute('aria-expanded', 'false')
  })

  it('on a phone, opening one group closes the others', async () => {
    renderLayout({ path: '/accounts' })
    await userEvent.click(group('Planning'))
    expect(group('Planning')).toHaveAttribute('aria-expanded', 'true')
    expect(group('Accounts')).toHaveAttribute('aria-expanded', 'false')
  })

  it('on a wide screen, leaves the other groups as they were', async () => {
    mockWideScreen()
    renderLayout({ path: '/accounts' })
    await userEvent.click(group('Planning'))
    expect(group('Planning')).toHaveAttribute('aria-expanded', 'true')
    expect(group('Accounts')).toHaveAttribute('aria-expanded', 'true')
  })
})
