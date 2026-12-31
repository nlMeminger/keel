import type { TileConfig } from '../../lib/dashboard-layout'

export interface User {
  id: string
  email: string
  username: string | null
  name: string
  timezone: string
  role: string
  status: string
  must_change_password: boolean
  dashboard_layout: TileConfig[] | null
  created_at: string
}

export interface SessionSummary {
  id: string
  created_at: string
  last_used_at: string | null
  user_agent: string | null
  is_current: boolean
}
