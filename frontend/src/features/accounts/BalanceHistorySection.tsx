import { Stack, Table, Text, Title } from '@mantine/core'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { PageControls } from '../../components/PageControls'
import { formatCurrency } from '../../lib/format-currency'
import { type BalanceEntry, useBalanceHistory } from './api'

const DAYS_PER_PAGE = 10

/** One row per day, a few days at a time. */
function BalanceTable({ entries }: { entries: BalanceEntry[] }) {
  const [page, setPage] = useState(1)

  // Entries come newest first, so the first one of each date is that day's final balance.
  const days = entries.filter((entry, index) => entry.date !== entries[index - 1]?.date)
  const firstRow = (page - 1) * DAYS_PER_PAGE

  return (
    <>
      <Table.ScrollContainer minWidth={240}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Balance</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {days.slice(firstRow, firstRow + DAYS_PER_PAGE).map((entry) => (
              <Table.Tr key={entry.date}>
                <Table.Td>{entry.date}</Table.Td>
                <Table.Td>{formatCurrency(entry.value)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <PageControls
        pagination={{
          page,
          page_size: DAYS_PER_PAGE,
          total_count: days.length,
          total_pages: Math.ceil(days.length / DAYS_PER_PAGE),
        }}
        onChange={setPage}
      />
    </>
  )
}

export function BalanceHistorySection({ accountId }: { accountId: string }) {
  const { data: entries, isLoading, isLoadingError, refetch } = useBalanceHistory(accountId)

  return (
    <Stack>
      <Title order={2} size="h4">
        Balance history
      </Title>
      {isLoadingError ? (
        <LoadError what="balance history" onRetry={refetch} />
      ) : isLoading || !entries ? (
        <Text>Loading balance history…</Text>
      ) : entries.length === 0 ? (
        <Text c="dimmed">No balance changes recorded yet.</Text>
      ) : (
        <BalanceTable entries={entries} />
      )}
    </Stack>
  )
}
