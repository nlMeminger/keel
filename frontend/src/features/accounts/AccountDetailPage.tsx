import { Badge, Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { LoadError } from '../../components/LoadError'
import { ApiError } from '../../lib/api-client'
import { formatCurrency } from '../../lib/format-currency'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import { ACCOUNT_TYPE_META, DETAIL_FIELDS, type AccountType } from './account-types'
import { AccountBankSection } from './AccountBankSection'
import { EditAccountForm } from './AccountsPage'
import { AccountTransactionsSection } from './AccountTransactionsSection'
import { type Account, useAccount, useDeactivateAccount } from './api'
import { BalanceHistorySection } from './BalanceHistorySection'
import { HoldingsSection } from './HoldingsSection'

export function AccountDetailPage() {
  const { accountId = '' } = useParams<{ accountId: string }>()
  const { data: account, isLoadingError, error, refetch } = useAccount(accountId)

  if (isLoadingError) {
    return error instanceof ApiError && error.status === 404 ? (
      <Text role="alert" c="red">
        Account not found.
      </Text>
    ) : (
      <LoadError what="the account" onRetry={refetch} />
    )
  }
  if (!account) return <Text>Loading account…</Text>

  // The key starts search, paging and open forms afresh when going from one account to another.
  return <AccountDetails key={account.id} account={account} />
}

/** Everything about one account. Each section below the details loads on its own, so one that
 * fails doesn't take the others with it. */
function AccountDetails({ account }: { account: Account }) {
  const deactivateAccount = useDeactivateAccount()
  const [editing, setEditing] = useState(false)

  const detailFields = DETAIL_FIELDS[account.account_type as AccountType] ?? []
  const detail = account.detail as Record<string, unknown>
  const meta = ACCOUNT_TYPE_META[account.account_type as AccountType]
  const Icon = meta.icon

  return (
    <Stack>
      <Group justify="space-between">
        <Group gap="sm">
          <ThemeIcon variant="light" color={meta.color} size="lg" radius="md">
            <Icon size={18} />
          </ThemeIcon>
          <Title order={1}>{account.name}</Title>
        </Group>
        {!editing && (
          <Group gap="xs">
            <Button size="sm" variant="subtle" onClick={() => setEditing(true)}>
              Edit
            </Button>
            {account.is_active && (
              <Button
                size="sm"
                variant="subtle"
                color="red"
                onClick={() => deactivateAccount.mutate(account.id)}
                loading={deactivateAccount.isPending}
              >
                Deactivate
              </Button>
            )}
          </Group>
        )}
      </Group>
      {editing && <EditAccountForm account={account} onClose={() => setEditing(false)} />}
      <Paper withBorder p="lg" radius="lg">
        <Stack gap="xs">
          <Group gap="xs">
            <Badge variant="light">{account.account_type}</Badge>
            {!account.is_active && (
              <Badge color="gray" variant="light">
                deactivated
              </Badge>
            )}
            {account.is_plaid_linked && account.bank_id && (
              <Badge
                component={Link}
                to={`/banks/${account.bank_id}`}
                color={POSITIVE_COLOR}
                variant="light"
              >
                bank-linked
              </Badge>
            )}
            {account.is_plaid_linked && !account.bank_id && (
              <Badge color={POSITIVE_COLOR} variant="light">
                bank-linked
              </Badge>
            )}
          </Group>
          <Text size="xl" fw={600}>
            {formatCurrency(account.balance)}
          </Text>
          {detailFields.map((field) => {
            const value = detail[field.key]
            if (value === undefined || value === null || value === '') return null
            return (
              <Text key={field.key} size="sm">
                {field.label}:{' '}
                {field.isMoney ? formatCurrency(value as string | number) : String(value)}
              </Text>
            )
          })}
        </Stack>
      </Paper>
      {account.is_plaid_linked && account.bank_id && (
        <AccountBankSection bankId={account.bank_id} />
      )}
      {account.account_type === 'investment' && (
        <HoldingsSection accountId={account.id} isLinked={account.is_plaid_linked} />
      )}
      <AccountTransactionsSection account={account} />
      <BalanceHistorySection accountId={account.id} />
    </Stack>
  )
}
