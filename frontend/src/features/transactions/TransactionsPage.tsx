import {
  Badge,
  Button,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { IconArrowsExchange } from '@tabler/icons-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { formatCurrency } from '../../lib/format-currency'
import { useAccounts } from '../accounts/api'
import { useCategories } from '../categories/api'
import { type TransactionFilters, useSuggestedTransfers, useUpdateTransaction } from './api'
import { CreateTransactionForm } from './CreateTransactionForm'
import { TransactionList } from './TransactionList'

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

export function TransactionsPage() {
  const { data: accounts } = useAccounts({ active: true })
  const { data: inactiveAccounts } = useAccounts({ active: false })
  const { data: categories } = useCategories('all')
  const [searchParams] = useSearchParams()
  const [filters, setFilters] = useState<TransactionFilters>({
    page: 1,
    account_id: searchParams.get('account_id') ?? undefined,
  })

  function updateFilter(patch: Partial<TransactionFilters>) {
    setFilters((prev) => ({ ...prev, ...patch, page: 1 }))
  }

  // Linked accounts' transactions come only from the bank. Going by the accounts known to be
  // manual means Delete stays hidden until they have loaded.
  const manualAccountIds = new Set(
    [...(accounts ?? []), ...(inactiveAccounts ?? [])]
      .filter((account) => !account.is_plaid_linked)
      .map((account) => account.id),
  )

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
      <TransactionList
        filters={filters}
        onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
        canDelete={(transaction) => manualAccountIds.has(transaction.account_id)}
      />
    </Stack>
  )
}
