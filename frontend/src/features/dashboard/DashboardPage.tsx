import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  ActionIcon,
  Badge,
  Button,
  Group,
  Menu,
  Paper,
  Progress,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core'
import {
  IconArrowDownRight,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconArrowUpRight,
  IconChartPie,
  IconCreditCard,
  IconEye,
  IconEyeOff,
  IconGripVertical,
  IconLayoutGrid,
  IconTrendingDown,
  IconTrendingUp,
} from '@tabler/icons-react'
import { type ComponentType, type ReactNode, useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { useMe, useUpdateMe } from '../auth/api'
import {
  DASHBOARD_LAYOUT_PRESETS,
  normalizeLayout,
  type TileConfig,
  type TileId,
} from '../../lib/dashboard-layout'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import { type DashboardSummary, useDashboardSummary } from './api'

const TILE_LABELS: Record<TileId, string> = {
  net_worth: 'Net worth',
  net_worth_change: 'Net worth change',
  inflow: 'This month inflow',
  outflow: 'This month outflow',
  credit_score: 'Latest credit score',
  budgets: 'Budgets',
  recent_transactions: 'Recent transactions',
}

function StatTileContent({
  label,
  value,
  icon: Icon,
  valueColor,
}: {
  label: string
  value: string
  icon: ComponentType<{ size?: number }>
  valueColor?: string
}) {
  return (
    <Paper withBorder p="lg" radius="lg" h="100%">
      <Group justify="space-between" align="flex-start" mb="xs">
        <Text size="sm" c="dimmed">
          {label}
        </Text>
        <ThemeIcon variant="light" color={valueColor ?? 'gray'} size="md" radius="md">
          <Icon size={16} />
        </ThemeIcon>
      </Group>
      <Text size="xl" fw={700} c={valueColor}>
        {value}
      </Text>
    </Paper>
  )
}

function CreditScoreTileContent({ summary }: { summary: DashboardSummary }) {
  const score = summary.latest_credit_score
  if (!score) return null
  return (
    <Paper withBorder p="lg" radius="lg" h="100%">
      <Group justify="space-between" align="flex-start" mb="xs">
        <Text size="sm" c="dimmed">
          Latest credit score
        </Text>
        <ThemeIcon variant="light" color="gray" size="md" radius="md">
          <IconCreditCard size={16} />
        </ThemeIcon>
      </Group>
      <Group gap="xs">
        <Text size="xl" fw={700}>
          {score.value}
        </Text>
        {score.trend && (
          <Text size="sm" c="dimmed">
            ({score.trend})
          </Text>
        )}
      </Group>
    </Paper>
  )
}

function BudgetsTileContent({ summary }: { summary: DashboardSummary }) {
  return (
    <Paper withBorder p="lg" radius="lg" h="100%">
      <Title order={2} size="h4" mb="sm">
        Budgets
      </Title>
      {summary.budgets.length === 0 ? (
        <Text c="dimmed">No budgets yet.</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {summary.budgets.map((budget) => {
            const limit = Number(budget.amount_limit)
            const spent = Number(budget.spend_so_far)
            const percent = limit > 0 ? Math.round((spent / limit) * 100) : 0
            const overBudget = percent >= 100
            return (
              <Paper
                key={budget.id}
                component="li"
                withBorder
                p="md"
                radius="lg"
                style={{ listStyle: 'none' }}
              >
                <Stack gap="xs">
                  <Group justify="space-between" align="flex-start">
                    <Group gap="sm">
                      <ThemeIcon
                        variant="light"
                        color={overBudget ? NEGATIVE_COLOR : POSITIVE_COLOR}
                        size="md"
                        radius="md"
                      >
                        <IconChartPie size={16} />
                      </ThemeIcon>
                      <Text size="sm" c="dimmed">
                        {formatCurrency(budget.spend_so_far)} of{' '}
                        {formatCurrency(budget.amount_limit)} spent ({percent}%)
                      </Text>
                    </Group>
                    <Badge color={overBudget ? NEGATIVE_COLOR : POSITIVE_COLOR} variant="light">
                      {overBudget ? 'Over budget' : 'On track'}
                    </Badge>
                  </Group>
                  <Progress
                    value={Math.min(100, percent)}
                    color={overBudget ? NEGATIVE_COLOR : POSITIVE_COLOR}
                  />
                </Stack>
              </Paper>
            )
          })}
        </Stack>
      )}
    </Paper>
  )
}

function RecentTransactionsTileContent({ summary }: { summary: DashboardSummary }) {
  return (
    <Paper withBorder p="lg" radius="lg" h="100%">
      <Title order={2} size="h4" mb="sm">
        Recent transactions
      </Title>
      {summary.recent_transactions.length === 0 ? (
        <Text c="dimmed">No transactions yet.</Text>
      ) : (
        <Table.ScrollContainer minWidth={400}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Description</Table.Th>
                <Table.Th>Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {summary.recent_transactions.map((txn) => (
                <Table.Tr key={txn.id}>
                  <Table.Td>{txn.date}</Table.Td>
                  <Table.Td>{txn.description}</Table.Td>
                  <Table.Td c={Number(txn.amount) < 0 ? NEGATIVE_COLOR : POSITIVE_COLOR}>
                    {formatCurrency(txn.amount)}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Paper>
  )
}

function renderTileContent(id: TileId, summary: DashboardSummary): ReactNode {
  const delta = Number(summary.net_worth_delta)
  switch (id) {
    case 'net_worth':
      return (
        <StatTileContent
          label="Net worth"
          value={formatCurrency(summary.net_worth)}
          icon={IconTrendingUp}
          valueColor={delta === 0 ? undefined : delta > 0 ? POSITIVE_COLOR : NEGATIVE_COLOR}
        />
      )
    case 'net_worth_change':
      return (
        <StatTileContent
          label="Net worth change (since last month)"
          value={formatCurrency(summary.net_worth_delta, { plusSign: true })}
          icon={delta >= 0 ? IconTrendingUp : IconTrendingDown}
          valueColor={delta === 0 ? undefined : delta > 0 ? POSITIVE_COLOR : NEGATIVE_COLOR}
        />
      )
    case 'inflow':
      return (
        <StatTileContent
          label="This month inflow"
          value={formatCurrency(summary.this_month_inflow)}
          icon={IconArrowUpRight}
          valueColor={POSITIVE_COLOR}
        />
      )
    case 'outflow':
      return (
        <StatTileContent
          label="This month outflow"
          value={formatCurrency(summary.this_month_outflow)}
          icon={IconArrowDownRight}
          valueColor={NEGATIVE_COLOR}
        />
      )
    case 'credit_score':
      return <CreditScoreTileContent summary={summary} />
    case 'budgets':
      return <BudgetsTileContent summary={summary} />
    case 'recent_transactions':
      return <RecentTransactionsTileContent summary={summary} />
  }
}

function TileGrid({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
        gap: 'var(--mantine-spacing-md)',
        alignItems: 'start',
      }}
    >
      {children}
    </div>
  )
}

function SortableTile({
  tile,
  customizing,
  onToggleVisible,
  onToggleSize,
  children,
}: {
  tile: TileConfig
  customizing: boolean
  onToggleVisible: () => void
  onToggleSize: () => void
  children: ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: tile.id,
  })
  const label = TILE_LABELS[tile.id]

  return (
    <div
      ref={setNodeRef}
      data-testid={`dashboard-tile-${tile.id}`}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        gridColumn: tile.size === 'wide' ? '1 / -1' : undefined,
        opacity: isDragging ? 0.5 : tile.visible ? 1 : 0.5,
      }}
    >
      {customizing && (
        <Group justify="space-between" mb={4}>
          <ActionIcon
            variant="subtle"
            size="sm"
            aria-label={`Drag ${label}`}
            {...attributes}
            {...listeners}
          >
            <IconGripVertical size={14} />
          </ActionIcon>
          <Group gap={4}>
            <ActionIcon
              variant="subtle"
              size="sm"
              onClick={onToggleSize}
              aria-label={`Make ${label} ${tile.size === 'wide' ? 'normal' : 'wide'}`}
            >
              {tile.size === 'wide' ? (
                <IconArrowsMinimize size={14} />
              ) : (
                <IconArrowsMaximize size={14} />
              )}
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              size="sm"
              onClick={onToggleVisible}
              aria-label={tile.visible ? `Hide ${label}` : `Show ${label}`}
            >
              {tile.visible ? <IconEye size={14} /> : <IconEyeOff size={14} />}
            </ActionIcon>
          </Group>
        </Group>
      )}
      {children}
    </div>
  )
}

export function DashboardPage() {
  const { data: summary, isLoading, isLoadingError, refetch } = useDashboardSummary()
  const { data: user } = useMe()
  const updateMe = useUpdateMe()

  const savedLayout = normalizeLayout(user?.dashboard_layout)
  const [customizing, setCustomizing] = useState(false)
  const [draftLayout, setDraftLayout] = useState<TileConfig[] | null>(null)
  const layout = draftLayout ?? savedLayout

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  if (isLoading || !summary) {
    return (
      <Stack>
        <Title order={1}>Dashboard</Title>
        {isLoadingError ? (
          <LoadError what="dashboard" onRetry={refetch} />
        ) : (
          <Text>Loading dashboard…</Text>
        )}
      </Stack>
    )
  }

  function persist(next: TileConfig[]) {
    updateMe.mutate({ dashboard_layout: next })
  }

  function startCustomizing() {
    setDraftLayout(savedLayout)
    setCustomizing(true)
  }

  function finishCustomizing() {
    if (draftLayout) persist(draftLayout)
    setCustomizing(false)
    setDraftLayout(null)
  }

  function applyPreset(preset: TileConfig[]) {
    setDraftLayout(preset)
    persist(preset)
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const current = draftLayout ?? savedLayout
    const oldIndex = current.findIndex((t) => t.id === active.id)
    const newIndex = current.findIndex((t) => t.id === over.id)
    setDraftLayout(arrayMove(current, oldIndex, newIndex))
  }

  function toggleVisible(id: TileId) {
    const current = draftLayout ?? savedLayout
    setDraftLayout(current.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t)))
  }

  function toggleSize(id: TileId) {
    const current = draftLayout ?? savedLayout
    setDraftLayout(
      current.map((t) => (t.id === id ? { ...t, size: t.size === 'wide' ? 'normal' : 'wide' } : t)),
    )
  }

  // A tile with no backing data (no credit score recorded yet) is left out entirely, in
  // customize mode too — there's nothing meaningful to show or toggle for it either way.
  const availableTiles = layout.filter(
    (tile) => tile.id !== 'credit_score' || summary.latest_credit_score,
  )
  const visibleTiles = customizing ? availableTiles : availableTiles.filter((t) => t.visible)

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>Dashboard</Title>
        <Group gap="xs">
          {customizing && (
            <Menu position="bottom-end">
              <Menu.Target>
                <Button variant="default" leftSection={<IconLayoutGrid size={16} />}>
                  Layout
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {DASHBOARD_LAYOUT_PRESETS.map((preset) => (
                  <Menu.Item key={preset.name} onClick={() => applyPreset(preset.layout)}>
                    {preset.name}
                  </Menu.Item>
                ))}
              </Menu.Dropdown>
            </Menu>
          )}
          <Button onClick={customizing ? finishCustomizing : startCustomizing}>
            {customizing ? 'Done' : 'Customize'}
          </Button>
        </Group>
      </Group>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={visibleTiles.map((t) => t.id)} strategy={rectSortingStrategy}>
          <TileGrid>
            {visibleTiles.map((tile) => (
              <SortableTile
                key={tile.id}
                tile={tile}
                customizing={customizing}
                onToggleVisible={() => toggleVisible(tile.id)}
                onToggleSize={() => toggleSize(tile.id)}
              >
                {renderTileContent(tile.id, summary)}
              </SortableTile>
            ))}
          </TileGrid>
        </SortableContext>
      </DndContext>
    </Stack>
  )
}
