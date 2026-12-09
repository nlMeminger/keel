// Keep in sync with backend/app/auth/schemas.py's DASHBOARD_TILE_IDS — duplicated by
// convention, same as account-types.ts's ACCOUNT_TYPES (SPEC.md §5).
export const DASHBOARD_TILE_IDS = [
  'net_worth',
  'net_worth_change',
  'inflow',
  'outflow',
  'credit_score',
  'budgets',
  'recent_transactions',
] as const

export type TileId = (typeof DASHBOARD_TILE_IDS)[number]
export type TileSize = 'normal' | 'wide'

export interface TileConfig {
  id: TileId
  visible: boolean
  size: TileSize
}

export const DEFAULT_DASHBOARD_LAYOUT: TileConfig[] = [
  { id: 'net_worth', visible: true, size: 'normal' },
  { id: 'net_worth_change', visible: true, size: 'normal' },
  { id: 'inflow', visible: true, size: 'normal' },
  { id: 'outflow', visible: true, size: 'normal' },
  { id: 'credit_score', visible: true, size: 'normal' },
  { id: 'budgets', visible: true, size: 'wide' },
  { id: 'recent_transactions', visible: true, size: 'wide' },
]

export const DASHBOARD_LAYOUT_PRESETS: { name: string; layout: TileConfig[] }[] = [
  { name: 'Overview', layout: DEFAULT_DASHBOARD_LAYOUT },
  {
    name: 'Budget-focused',
    layout: [
      { id: 'budgets', visible: true, size: 'wide' },
      { id: 'recent_transactions', visible: true, size: 'wide' },
      { id: 'net_worth', visible: true, size: 'normal' },
      { id: 'outflow', visible: true, size: 'normal' },
      { id: 'net_worth_change', visible: false, size: 'normal' },
      { id: 'inflow', visible: false, size: 'normal' },
      { id: 'credit_score', visible: false, size: 'normal' },
    ],
  },
  {
    name: 'Minimal',
    layout: [
      { id: 'net_worth', visible: true, size: 'wide' },
      { id: 'budgets', visible: true, size: 'wide' },
      { id: 'net_worth_change', visible: false, size: 'normal' },
      { id: 'inflow', visible: false, size: 'normal' },
      { id: 'outflow', visible: false, size: 'normal' },
      { id: 'credit_score', visible: false, size: 'normal' },
      { id: 'recent_transactions', visible: false, size: 'normal' },
    ],
  },
]

const TILE_ID_SET: ReadonlySet<string> = new Set(DASHBOARD_TILE_IDS)

/** Drops any unknown ids (e.g. from an older/newer schema) and appends any known tile missing
 * from a saved layout — using the fallback's config for it — so a saved layout from before a
 * tile existed still shows that tile rather than silently hiding it forever. */
export function normalizeLayout(
  layout: TileConfig[] | null | undefined,
  fallback: TileConfig[] = DEFAULT_DASHBOARD_LAYOUT,
): TileConfig[] {
  if (!layout) return fallback
  const known = layout.filter((tile) => TILE_ID_SET.has(tile.id))
  const present = new Set(known.map((tile) => tile.id))
  const missing = fallback.filter((tile) => !present.has(tile.id))
  return [...known, ...missing]
}
