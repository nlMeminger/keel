import { Group, Stack, TextInput, Title } from '@mantine/core'
import { useState } from 'react'
import type { TransactionFilters } from '../transactions/api'
import { CreateTransactionForm } from '../transactions/CreateTransactionForm'
import { TransactionList } from '../transactions/TransactionList'
import type { Account } from './api'

/** The account's own transactions, with search and paging. A linked account's come only from the
 * bank, so they can't be added or deleted here; neither can new ones go to a deactivated account. */
export function AccountTransactionsSection({ account }: { account: Account }) {
  const [filters, setFilters] = useState<TransactionFilters>({ page: 1, account_id: account.id })

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2} size="h4">
          Transactions
        </Title>
        {!account.is_plaid_linked && account.is_active && (
          <CreateTransactionForm accountId={account.id} />
        )}
      </Group>
      <TextInput
        label="Description contains"
        value={filters.description ?? ''}
        onChange={(e) =>
          setFilters((prev) => ({ ...prev, description: e.target.value || undefined, page: 1 }))
        }
      />
      <TransactionList
        filters={filters}
        onPageChange={(page) => setFilters((prev) => ({ ...prev, page }))}
        canDelete={() => !account.is_plaid_linked}
      />
    </Stack>
  )
}
