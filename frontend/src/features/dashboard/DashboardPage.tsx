import {
  Badge,
  Group,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core'
import {
  IconArrowDownRight,
  IconArrowUpRight,
  IconChartPie,
  IconCreditCard,
  IconTrendingDown,
  IconTrendingUp,
} from '@tabler/icons-react'
import type { ComponentType } from 'react'
import { useDashboardSummary } from './api'

// Blue for "more/better", amber for "less/worse" — kept distinguishable by more than
// hue alone (and avoids the red/green pairing that's hardest to tell apart).
const POSITIVE_COLOR = 'accent'
const NEGATIVE_COLOR = 'orange'

function StatCard({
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
    <Paper withBorder p="lg" radius="lg">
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

export function DashboardPage() {
  const { data: summary, isLoading } = useDashboardSummary()

  if (isLoading || !summary) {
    return (
      <Stack>
        <Title order={1}>Dashboard</Title>
        <Text>Loading dashboard…</Text>
      </Stack>
    )
  }

  const delta = Number(summary.net_worth_delta)

  return (
    <Stack>
      <Title order={1}>Dashboard</Title>

      <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
        <StatCard
          label="Net worth"
          value={summary.net_worth}
          icon={IconTrendingUp}
          valueColor={delta === 0 ? undefined : delta > 0 ? POSITIVE_COLOR : NEGATIVE_COLOR}
        />
        <StatCard
          label="Net worth change (since last month)"
          value={`${delta >= 0 ? '+' : ''}${summary.net_worth_delta}`}
          icon={delta >= 0 ? IconTrendingUp : IconTrendingDown}
          valueColor={delta === 0 ? undefined : delta > 0 ? POSITIVE_COLOR : NEGATIVE_COLOR}
        />
        <StatCard
          label="This month inflow"
          value={summary.this_month_inflow}
          icon={IconArrowUpRight}
          valueColor={POSITIVE_COLOR}
        />
        <StatCard
          label="This month outflow"
          value={summary.this_month_outflow}
          icon={IconArrowDownRight}
          valueColor={NEGATIVE_COLOR}
        />
      </SimpleGrid>

      {summary.latest_credit_score && (
        <Paper withBorder p="lg" radius="lg">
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
              {summary.latest_credit_score.value}
            </Text>
            {summary.latest_credit_score.trend && (
              <Text size="sm" c="dimmed">
                ({summary.latest_credit_score.trend})
              </Text>
            )}
          </Group>
        </Paper>
      )}

      <Title order={2} size="h3">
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
                        {budget.spend_so_far} of {budget.amount_limit} spent ({percent}%)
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

      <Title order={2} size="h3">
        Recent transactions
      </Title>
      {summary.recent_transactions.length === 0 ? (
        <Text c="dimmed">No transactions yet.</Text>
      ) : (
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
                  {txn.amount}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  )
}
