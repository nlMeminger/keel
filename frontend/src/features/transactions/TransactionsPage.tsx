import {
  Badge,
  Button,
  Group,
  Modal,
  NativeSelect,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconArrowsExchange, IconArrowsLeftRight } from '@tabler/icons-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAccounts } from '../accounts/api'
import { type Category, useCategories } from '../categories/api'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { PageControls } from '../../components/PageControls'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import {
  type Transaction,
  type TransactionFilters,
  useCreateTransaction,
  useDeleteTransaction,
  useSuggestedTransfers,
  useTransactions,
  useUpdateTransaction,
} from './api'

function CreateTransactionForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const { data: accounts } = useAccounts({ active: true })
  const { data: categories } = useCategories('all')
  const createTransaction = useCreateTransaction()

  const [accountId, setAccountId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [date, setDate] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createTransaction.mutate(
      {
        account_id: accountId,
        category_id: categoryId || null,
        amount,
        description,
        date,
        pending: false,
      },
      {
        onSuccess: () => {
          setAmount('')
          setDescription('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add transaction</Button>
      <Modal opened={opened} onClose={close} title="Add transaction">
        <Stack component="form" onSubmit={handleSubmit}>
          <NativeSelect
            label="Account"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            required
            data={[
              { value: '', label: 'Select account…' },
              ...(accounts ?? []).map((account) => ({ value: account.id, label: account.name })),
            ]}
          />
          <NativeSelect
            label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            data={[
              { value: '', label: 'Uncategorized' },
              ...(categories ?? []).map((category) => ({
                value: category.id,
                label: category.primary_category,
              })),
            ]}
          />
          <MoneyInput
            signed
            label="Amount (positive = inflow, negative = outflow)"
            value={amount}
            onChange={setAmount}
            required
          />
          <TextInput
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
          <TextInput
            label="Date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
          <Button type="submit" loading={createTransaction.isPending}>
            Create transaction
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function SuggestedTransfers() {
  const { data: suggestions = [] } = useSuggestedTransfers()
  const updateTransaction = useUpdateTransaction()

  if (suggestions.length === 0) return null

  return (
    <Paper withBorder p="lg" radius="lg">
      <Stack>
        <Title order={2} size="h4">
          Suggested transfers
        </Title>
        {suggestions.map((txn) => (
          <Group key={txn.id} justify="space-between">
            <Group gap="xs">
              <ThemeIcon variant="light" color="accent" size="md" radius="md">
                <IconArrowsExchange size={16} />
              </ThemeIcon>
              <Text size="sm">
                {txn.date} — {txn.description} ({formatCurrency(txn.amount)})
              </Text>
              <Badge variant="outline" color="accent">
                Suggested match
              </Badge>
            </Group>
            <Group gap="xs">
              <Button
                size="sm"
                onClick={() =>
                  updateTransaction.mutate({ id: txn.id, input: { transfer_status: 'confirmed' } })
                }
                loading={updateTransaction.isPending}
              >
                Confirm transfer
              </Button>
              <Button
                size="sm"
                variant="subtle"
                onClick={() =>
                  updateTransaction.mutate({ id: txn.id, input: { transfer_status: 'rejected' } })
                }
                loading={updateTransaction.isPending}
              >
                Not a transfer
              </Button>
            </Group>
          </Group>
        ))}
      </Stack>
    </Paper>
  )
}

/** A transaction's category, saved as soon as another one is picked. */
function CategoryPicker({
  transaction,
  categories,
}: {
  transaction: Transaction
  categories: Category[] | undefined
}) {
  const updateTransaction = useUpdateTransaction()

  // A confirmed transfer stays out of every total whatever its category, so a change here would
  // look as if it made the transaction count again.
  if (transaction.is_transfer) {
    const category = categories?.find((c) => c.id === transaction.category_id)
    return <Text size="sm">{category?.primary_category}</Text>
  }

  // The new choice shows while it saves. If saving fails, the stored one comes back.
  const categoryId = updateTransaction.isPending
    ? updateTransaction.variables.input.category_id
    : transaction.category_id

  return (
    // Not a NativeSelect: with those, arrow keys can change the value, and so save, at every step.
    <Select
      size="xs"
      aria-label={`Category for ${transaction.description}`}
      allowDeselect={false}
      // The list is wider than the field, so longer names fit.
      comboboxProps={{ width: 260, position: 'bottom-start' }}
      disabled={!categories || updateTransaction.isPending}
      value={categoryId ?? ''}
      onChange={(value) =>
        updateTransaction.mutate({ id: transaction.id, input: { category_id: value || null } })
      }
      data={[
        { value: '', label: 'Uncategorized' },
        ...(categories ?? []).map((c) => ({ value: c.id, label: c.primary_category })),
      ]}
      error={updateTransaction.isError && `Could not save: ${updateTransaction.error.message}`}
    />
  )
}

function TransactionRow({
  transaction,
  categories,
}: {
  transaction: Transaction
  categories: Category[] | undefined
}) {
  const updateTransaction = useUpdateTransaction()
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
        <Button
          size="xs"
          variant="subtle"
          color="red"
          onClick={() => deleteTransaction.mutate(transaction.id)}
          loading={deleteTransaction.isPending}
        >
          Delete
        </Button>
      </Table.Td>
    </Table.Tr>
  )
}

export function TransactionsPage() {
  const { data: accounts } = useAccounts({ active: true })
  const { data: categories } = useCategories('all')
  const [searchParams] = useSearchParams()
  const [filters, setFilters] = useState<TransactionFilters>({
    page: 1,
    account_id: searchParams.get('account_id') ?? undefined,
  })

  const { data, isLoading, isLoadingError, refetch } = useTransactions(filters)

  function updateFilter(patch: Partial<TransactionFilters>) {
    setFilters((prev) => ({ ...prev, ...patch, page: 1 }))
  }

  return (
    <Stack>
      <Title order={1}>Transactions</Title>
      <CreateTransactionForm />
      <SuggestedTransfers />

      <Paper withBorder p="lg" radius="lg">
        <Stack>
          <Title order={2} size="h4">
            Filters
          </Title>
          <SimpleGrid cols={{ base: 1, sm: 3 }}>
            <NativeSelect
              label="Filter by account"
              value={filters.account_id ?? ''}
              onChange={(e) => updateFilter({ account_id: e.target.value || undefined })}
              data={[
                { value: '', label: 'All accounts' },
                ...(accounts ?? []).map((account) => ({ value: account.id, label: account.name })),
              ]}
            />
            <NativeSelect
              label="Filter by category"
              value={filters.category_id ?? ''}
              onChange={(e) => updateFilter({ category_id: e.target.value || undefined })}
              data={[
                { value: '', label: 'All categories' },
                ...(categories ?? []).map((c) => ({ value: c.id, label: c.primary_category })),
              ]}
            />
            <TextInput
              label="Description contains"
              value={filters.description ?? ''}
              onChange={(e) => updateFilter({ description: e.target.value || undefined })}
            />
          </SimpleGrid>
        </Stack>
      </Paper>

      <Title order={2} size="h4">
        All transactions
      </Title>
      {isLoadingError ? (
        <LoadError what="transactions" onRetry={refetch} />
      ) : isLoading || !data ? (
        <Text>Loading transactions…</Text>
      ) : (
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
                  <TransactionRow key={txn.id} transaction={txn} categories={categories} />
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          <PageControls
            pagination={data.pagination}
            onChange={(page) => setFilters((prev) => ({ ...prev, page }))}
          />
        </>
      )}
    </Stack>
  )
}
