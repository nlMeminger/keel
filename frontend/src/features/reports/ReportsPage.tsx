import {
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import {
  useCashFlow,
  useCreditHealth,
  useInvestments,
  useNetWorthHistory,
  useSpendingByCategory,
} from './api'
import { type DateRange, isValidRange, type Period, PERIOD_LABELS, periodRange } from './periods'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap="sm">
      <Title order={2} size="h3">
        {title}
      </Title>
      {children}
    </Stack>
  )
}

function NetWorthHistorySection({ range }: { range: DateRange }) {
  const { data, isLoading, isLoadingError, refetch } = useNetWorthHistory(range)
  if (isLoadingError) return <LoadError what="net worth history" onRetry={refetch} />
  if (isLoading || !data) return <Text c="dimmed">Loading…</Text>
  if (data.length === 0) return <Text c="dimmed">No history in this period.</Text>
  return (
    <Table.ScrollContainer minWidth={240}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Date</Table.Th>
            <Table.Th>Net worth</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.map((point) => (
            <Table.Tr key={point.date}>
              <Table.Td>{point.date}</Table.Td>
              <Table.Td>{formatCurrency(point.net_worth)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

function CashFlowSection({ range }: { range: DateRange }) {
  const { data, isLoading, isLoadingError, refetch } = useCashFlow(range)
  if (isLoadingError) return <LoadError what="cash flow" onRetry={refetch} />
  if (isLoading || !data) return <Text c="dimmed">Loading…</Text>
  if (data.length === 0) return <Text c="dimmed">No activity in this period.</Text>
  return (
    <Table.ScrollContainer minWidth={360}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Period</Table.Th>
            <Table.Th>Inflow</Table.Th>
            <Table.Th>Outflow</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.map((point) => (
            <Table.Tr key={point.period_start}>
              <Table.Td>
                {point.period_start}
                {point.period_end !== point.period_start && ` – ${point.period_end}`}
              </Table.Td>
              <Table.Td c={POSITIVE_COLOR}>{formatCurrency(point.inflow)}</Table.Td>
              <Table.Td c={NEGATIVE_COLOR}>{formatCurrency(point.outflow)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
        <Table.Tfoot>
          <Table.Tr>
            <Table.Th>Total</Table.Th>
            <Table.Th c={POSITIVE_COLOR}>
              {formatCurrency(data.reduce((sum, point) => sum + Number(point.inflow), 0))}
            </Table.Th>
            <Table.Th c={NEGATIVE_COLOR}>
              {formatCurrency(data.reduce((sum, point) => sum + Number(point.outflow), 0))}
            </Table.Th>
          </Table.Tr>
        </Table.Tfoot>
      </Table>
    </Table.ScrollContainer>
  )
}

function SpendingByCategorySection({ range }: { range: DateRange }) {
  const { data, isLoading, isLoadingError, refetch } = useSpendingByCategory(range)
  if (isLoadingError) return <LoadError what="spending by category" onRetry={refetch} />
  if (isLoading || !data) return <Text c="dimmed">Loading…</Text>
  if (data.length === 0) return <Text c="dimmed">No spending in this period.</Text>
  return (
    <Table.ScrollContainer minWidth={240}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Category</Table.Th>
            <Table.Th>Total</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.map((row) => (
            <Table.Tr key={row.category_id ?? 'uncategorized'}>
              <Table.Td>{row.category_name ?? 'Uncategorized'}</Table.Td>
              <Table.Td>{formatCurrency(row.total)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

function CreditHealthSection({ range }: { range: DateRange }) {
  const { data, isLoading, isLoadingError, refetch } = useCreditHealth(range)
  if (isLoadingError) return <LoadError what="credit health" onRetry={refetch} />
  if (isLoading || !data) return <Text c="dimmed">Loading…</Text>
  return (
    <Stack gap="md">
      {data.accounts.length === 0 ? (
        <Text c="dimmed">No credit card accounts yet.</Text>
      ) : (
        <Table.ScrollContainer minWidth={440}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Account</Table.Th>
                <Table.Th>Balance</Table.Th>
                <Table.Th>Limit</Table.Th>
                <Table.Th>Utilization</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.accounts.map((row) => (
                <Table.Tr key={row.account_id}>
                  <Table.Td>{row.name}</Table.Td>
                  <Table.Td>{formatCurrency(row.balance)}</Table.Td>
                  <Table.Td>{formatCurrency(row.credit_limit)}</Table.Td>
                  <Table.Td>
                    {row.utilization === null
                      ? '—'
                      : `${Math.round(Number(row.utilization) * 100)}%`}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {data.overall_utilization !== null && (
        <Text size="sm" c="dimmed">
          Overall utilization: {Math.round(Number(data.overall_utilization) * 100)}%
        </Text>
      )}
      {data.credit_score_history.length === 0 ? (
        <Text c="dimmed">No credit scores in this period.</Text>
      ) : (
        <Table.ScrollContainer minWidth={240}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Score</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.credit_score_history.map((point) => (
                <Table.Tr key={point.date}>
                  <Table.Td>{point.date}</Table.Td>
                  <Table.Td>{point.value}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  )
}

function InvestmentsSection() {
  const { data, isLoading, isLoadingError, refetch } = useInvestments()
  if (isLoadingError) return <LoadError what="investments" onRetry={refetch} />
  if (isLoading || !data) return <Text c="dimmed">Loading…</Text>
  if (data.length === 0) return <Text c="dimmed">No holdings yet.</Text>
  return (
    <Table.ScrollContainer minWidth={520}>
      <Table>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Symbol</Table.Th>
            <Table.Th>Quantity</Table.Th>
            <Table.Th>Cost basis</Table.Th>
            <Table.Th>Current value</Table.Th>
            <Table.Th>Gain/loss</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.map((holding) => (
            <Table.Tr key={holding.id}>
              <Table.Td>{holding.symbol}</Table.Td>
              <Table.Td>{holding.quantity}</Table.Td>
              <Table.Td>{formatCurrency(holding.cost_basis)}</Table.Td>
              <Table.Td>{formatCurrency(holding.current_value)}</Table.Td>
              <Table.Td
                c={
                  holding.gain_loss == null
                    ? undefined
                    : Number(holding.gain_loss) < 0
                      ? NEGATIVE_COLOR
                      : POSITIVE_COLOR
                }
              >
                {formatCurrency(holding.gain_loss)}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

export function ReportsPage() {
  const [period, setPeriod] = useState<Period>('this_month')
  // What the two date fields hold, and the last complete range they held. The reports keep
  // showing that one while a date is being typed.
  const [typed, setTyped] = useState(() => periodRange('this_month', new Date()))
  const [customRange, setCustomRange] = useState(typed)
  const range = period === 'custom' ? customRange : periodRange(period, new Date())

  function changeDates(change: Partial<DateRange>) {
    const next = { ...typed, ...change }
    setTyped(next)
    if (isValidRange(next)) setCustomRange(next)
  }

  return (
    <Stack>
      <Title order={1}>Reports</Title>
      <Group align="flex-start">
        <NativeSelect
          label="Time period"
          value={period}
          onChange={(event) => setPeriod(event.currentTarget.value as Period)}
          data={Object.entries(PERIOD_LABELS).map(([value, label]) => ({ value, label }))}
        />
        {period === 'custom' && (
          <>
            <TextInput
              label="From"
              type="date"
              value={typed.from}
              onChange={(event) => changeDates({ from: event.currentTarget.value })}
              error={!isValidRange(typed) && 'Pick a start date on or before the end date.'}
            />
            <TextInput
              label="To"
              type="date"
              value={typed.to}
              onChange={(event) => changeDates({ to: event.currentTarget.value })}
            />
          </>
        )}
      </Group>
      <Text size="sm" c="dimmed">
        {period !== 'all_time' && `Showing ${range.from} to ${range.to}. `}
        Card balances and investments are always current.
      </Text>
      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Paper withBorder p="lg" radius="lg">
          <Section title="Net worth history">
            <NetWorthHistorySection range={range} />
          </Section>
        </Paper>
        <Paper withBorder p="lg" radius="lg">
          <Section title="Cash flow">
            <CashFlowSection range={range} />
          </Section>
        </Paper>
        <Paper withBorder p="lg" radius="lg">
          <Section title="Spending by category">
            <SpendingByCategorySection range={range} />
          </Section>
        </Paper>
        <Paper withBorder p="lg" radius="lg">
          <Section title="Credit health">
            <CreditHealthSection range={range} />
          </Section>
        </Paper>
      </SimpleGrid>
      <Paper withBorder p="lg" radius="lg">
        <Section title="Investments">
          <InvestmentsSection />
        </Section>
      </Paper>
    </Stack>
  )
}
