import { Badge, Button, Group, Paper, Stack, Text, Title } from '@mantine/core'
import { Link } from 'react-router-dom'
import { LoadError } from '../../components/LoadError'
import {
  BANK_HEALTH_COLOR,
  BANK_HEALTH_LABEL,
  type BankHealth,
  useBank,
  useBankSync,
} from '../banks/api'
import { ReconnectButton } from '../banks/ReconnectButton'
import { RelinkNotice } from '../banks/RelinkNotice'

/** The bank a linked account comes from: its health, when it last synced, and a button to sync it
 * now. A finished sync refreshes everything else on the page too (see useBankSync). */
export function AccountBankSection({ bankId }: { bankId: string }) {
  const { data: bank, isLoading, isLoadingError, refetch } = useBank(bankId)
  const { sync, isSyncing, syncError } = useBankSync(bankId)

  if (isLoadingError) return <LoadError what="the bank" onRetry={refetch} />
  if (isLoading || !bank) return <Text>Loading bank…</Text>

  const health = bank.health as BankHealth

  return (
    <Paper withBorder p="lg" radius="lg">
      <Stack gap="xs">
        <Group justify="space-between">
          <Title order={2} size="h4" style={{ overflowWrap: 'anywhere' }}>
            <Link to={`/banks/${bankId}`}>{bank.institution_name}</Link>
          </Title>
          <Badge color={BANK_HEALTH_COLOR[health]} variant="light">
            {BANK_HEALTH_LABEL[health]}
          </Badge>
        </Group>
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            {bank.last_synced_at
              ? `Last synced ${new Date(bank.last_synced_at).toLocaleString()}`
              : 'Never synced'}
          </Text>
          <Group align="flex-start" gap="xs">
            {health === 'needs_reauth' && (
              <ReconnectButton bankId={bankId} size="sm" onReconnected={sync} />
            )}
            <Button size="sm" variant="light" onClick={sync} loading={isSyncing}>
              Sync now
            </Button>
          </Group>
        </Group>
        <RelinkNotice bank={bank} />
        {syncError && (
          <Text role="alert" c="red" size="sm">
            {syncError}
          </Text>
        )}
      </Stack>
    </Paper>
  )
}
