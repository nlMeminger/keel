import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useMe } from '../features/auth/api'
import { useAuthStatus } from '../features/auth/auth-status-context'

const CHANGE_PASSWORD_PATH = '/settings/password'

export function ProtectedRoute() {
  const status = useAuthStatus()
  const location = useLocation()
  const { data: user } = useMe()

  if (status === 'loading') {
    return <p>Loading…</p>
  }
  if (status === 'unauthenticated') {
    return <Navigate to="/login" replace />
  }
  // A forced password reset (admin-initiated, or an account provisioned that way) blocks
  // every other page until it's cleared - the change-password page itself stays reachable.
  if (user?.must_change_password && location.pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />
  }
  return <Outlet />
}
