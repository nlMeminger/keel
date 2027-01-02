import { Badge, Button, Group, Stack, Table, Text, TextInput, ThemeIcon } from '@mantine/core'
import { IconArrowsLeftRight } from '@tabler/icons-react'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { PageControls } from '../../components/PageControls'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import { type Category, useCategories } from '../categories/api'
import {
  type Transaction,
  type TransactionFilters,
  useDeleteTransaction,
  useTransactions,
  useUpdateTransaction,
} from './api'
import { CategoryPicker } from './CategoryPicker'

function TransactionRow({
  transaction,
  categories,
  canDelete,
}: {
  transaction: Transaction
  categories: Category[] | undefined
  canDelete: boolean
}) {
  const updateTransaction = useUpdateTransaction()
  const undoTransfer = useUpdateTransaction()
  const deleteTransaction = useDeleteTransaction()
  const [editingNotes, setEditingNotes] = useState(false)
  const [notes, setNotes] = useState(transaction.notes ?? '')

  function handleSaveNotes() {
    updateTransaction.mutate(
      { id: transaction.id, input: { notes } },
      { onSuccess: () => setEditingNotes(false) },
    )
  }

  return (
    <Table.Tr>
      <Table.Td>{transaction.date}</Table.Td>
      <Table.Td>
        <Group gap="xs" wrap="nowrap">
          <ThemeIcon
            variant="light"
            color={transaction.is_transfer ? 'grape' : 'gray'}
            size="sm"
            radius="md"
          >
            <IconArrowsLeftRight size={13} />
          </ThemeIcon>
          <span>{transaction.description}</span>
        </Group>
      </Table.Td>
      <Table.Td miw={180}>
        <CategoryPicker transaction={transaction} categories={categories} />
      </Table.Td>
      <Table.Td c={Number(transaction.amount) < 0 ? NEGATIVE_COLOR : POSITIVE_COLOR} fw={600}>
        {formatCurrency(transaction.amount)}
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          {transaction.pending && <Badge size="sm">pending</Badge>}
          {transaction.is_transfer && (
            <Badge size="sm" color="grape">
              transfer
            </Badge>
          )}
        </Group>
      </Table.Td>
      <Table.Td>
        {editingNotes ? (
          <Group gap="xs" wrap="nowrap">
            <TextInput
              size="xs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              aria-label="Notes"
            />
            <Button size="xs" onClick={handleSaveNotes} loading={updateTransaction.isPending}>
              Save notes
            </Button>
          </Group>
        ) : (
          <Button size="xs" variant="subtle" onClick={() => setEditingNotes(true)}>
            {transaction.notes ? `Notes: ${transaction.notes}` : 'Add note'}
          </Button>
        )}
      </Table.Td>
      <Table.Td>
        <Stack gap={4} align="flex-start">
          {transaction.is_transfer && (
            <Button
              size="xs"
              variant="subtle"
              onClick={() =>
                undoTransfer.mutate({ id: transaction.id, input: { transfer_status: 'rejected' } })
              }
              loading={undoTransfer.isPending}
            >
              Undo transfer
            </Button>
          )}
          {undoTransfer.isError && (
            <Text role="alert" c="red" size="sm" style={{ overflowWrap: 'anywhere' }}>
              Could not undo: {undoTransfer.error.message}
            </Text>
          )}
          {canDelete && (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              onClick={() => deleteTransaction.mutate(transaction.id)}
              loading={deleteTransaction.isPending}
            >
              Delete
            </Button>
          )}
          {deleteTransaction.isError && (
            <Text role="alert" c="red" size="sm" style={{ overflowWrap: 'anywhere' }}>
              Could not delete: {deleteTransaction.error.message}
            </Text>
          )}
        </Stack>
      </Table.Td>
    </Table.Tr>
  )
}

/** One page of the transactions matching `filters`, newest first, with their notes and paging.
 * Shared by the Transactions page and each account's page. The filters stay with the caller,
 * which also decides what controls to show for them, and which transactions can be deleted: only
 * those on manual accounts. */
export function TransactionList({
  filters,
  onPageChange,
  canDelete,
}: {
  filters: TransactionFilters
  onPageChange: (page: number) => void
  canDelete: (transaction: Transaction) => boolean
}) {
  const { data: categories } = useCategories('all')
  const { data, isLoading, isLoadingError, refetch } = useTransactions(filters)

  if (isLoadingError) return <LoadError what="transactions" onRetry={refetch} />
  if (isLoading || !data) return <Text>Loading transactions…</Text>

  return (
    <>
      <Table.ScrollContainer minWidth={880}>
        <Table verticalSpacing="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Description</Table.Th>
              <Table.Th>Category</Table.Th>
              <Table.Th>Amount</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Notes</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.data.map((txn) => (
              <TransactionRow
                key={txn.id}
                transaction={txn}
                categories={categories}
                canDelete={canDelete(txn)}
              />
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {data.pagination.total_count === 0 && <Text c="dimmed">No transactions found.</Text>}
      <PageControls pagination={data.pagination} onChange={onPageChange} />
    </>
  )
}
