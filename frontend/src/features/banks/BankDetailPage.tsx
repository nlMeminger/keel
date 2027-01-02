import { Badge, Button, Group, Stack, Text, Title } from '@mantine/core'
import { useNavigate, useParams } from 'react-router-dom'
import { LoadError } from '../../components/LoadError'
import { AccountRow } from '../accounts/AccountsPage'
import { useAccounts } from '../accounts/api'
import {
  BANK_HEALTH_COLOR,
  BANK_HEALTH_LABEL,
  type BankHealth,
  useBank,
  useBankSync,
  useUnlinkBank,
} from './api'
import { AccountMatching } from './AccountMatching'
import { ReconnectButton } from './ReconnectButton'
import { RelinkNotice } from './RelinkNotice'

export function BankDetailPage() {
  const { bankId = '' } = useParams<{ bankId: string }>()
  const navigate = useNavigate()
  const { data: bank, isLoading, isError } = useBank(bankId)
  const {
    data: accounts,
    isLoading: accountsLoading,
    isLoadingError: accountsFailed,
    refetch: refetchAccounts,
  } = useAccounts({ bank_id: bankId })
  const { sync, isSyncing, syncError } = useBankSync(bankId)
  const unlinkBank = useUnlinkBank()

  if (isLoading) return <Text>Loading bank…</Text>
  if (isError || !bank) {
    return (
      <Text role="alert" c="red">
        Bank not found.
      </Text>
    )
  }

  const health = bank.health as BankHealth
  const statusColor = bank.is_plaid_linked ? BANK_HEALTH_COLOR[health] : 'gray'

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>{bank.is_plaid_linked ? bank.institution_name : bank.name}</Title>
        <Badge color={statusColor} variant="light">
          {bank.is_plaid_linked ? BANK_HEALTH_LABEL[health] : 'Manual'}
        </Badge>
      </Group>
      {bank.is_plaid_linked && (
        <Text size="sm" c="dimmed">
          {bank.last_synced_at ? `Last synced ${bank.last_synced_at}` : 'Never synced'}
        </Text>
      )}
      <Group align="flex-start">
        {bank.is_plaid_linked && health === 'needs_reauth' && (
          <ReconnectButton bankId={bankId} size="sm" onReconnected={sync} />
        )}
        {bank.is_plaid_linked && (
          <Button size="sm" onClick={sync} loading={isSyncing}>
            Sync now
          </Button>
        )}
        <Button
          size="sm"
          variant="subtle"
          color="red"
          onClick={() => unlinkBank.mutate(bankId, { onSuccess: () => navigate('/banks') })}
          loading={unlinkBank.isPending}
        >
          Unlink
        </Button>
      </Group>
      <RelinkNotice bank={bank} />
      {unlinkBank.isError && (
        <Text role="alert" c="red" size="sm">
          Could not unlink: {unlinkBank.error.message}
        </Text>
      )}
      {syncError && (
        <Text role="alert" c="red" size="sm">
          {syncError}
        </Text>
      )}
      {bank.is_plaid_linked && <AccountMatching bank={bank} onMatched={sync} />}

      <Title order={2} size="h4">
        Accounts
      </Title>
      {accountsFailed ? (
        <LoadError what="accounts" onRetry={refetchAccounts} />
      ) : accountsLoading || !accounts ? (
        <Text>Loading accounts…</Text>
      ) : accounts.length === 0 ? (
        <Text c="dimmed">No accounts pulled for this bank yet.</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {accounts.map((account) => (
            <AccountRow key={account.id} account={account} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
