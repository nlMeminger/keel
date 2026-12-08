import { Badge, Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconBuildingBank } from '@tabler/icons-react'
import { Link } from 'react-router-dom'
import {
  BANK_HEALTH_COLOR,
  BANK_HEALTH_LABEL,
  type Bank,
  useBankSync,
  useBanks,
  useUnlinkBank,
} from './api'
import { LinkBankButton } from './LinkBankButton'

function BankRow({ bank }: { bank: Bank }) {
  const { sync, isSyncing, syncError } = useBankSync(bank.id)
  const unlinkBank = useUnlinkBank()

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      <Group justify="space-between">
        <Group gap="sm">
          <ThemeIcon variant="light" color={BANK_HEALTH_COLOR[bank.health]} size="lg" radius="md">
            <IconBuildingBank size={18} />
          </ThemeIcon>
          <Stack gap={2}>
            <Text component={Link} to={`/banks/${bank.id}`} fw={600}>
              {bank.institution_name}
            </Text>
            <Text size="sm" c="dimmed">
              {bank.account_count} account{bank.account_count === 1 ? '' : 's'} ·{' '}
              {bank.last_synced_at ? `last synced ${bank.last_synced_at}` : 'never synced'}
            </Text>
            {syncError && (
              <Text role="alert" c="red" size="sm">
                {syncError}
              </Text>
            )}
          </Stack>
        </Group>
        <Group gap="xs">
          <Badge color={BANK_HEALTH_COLOR[bank.health]} variant="light">
            {BANK_HEALTH_LABEL[bank.health]}
          </Badge>
          <Button size="xs" variant="subtle" onClick={sync} loading={isSyncing}>
            Sync now
          </Button>
          <Button
            size="xs"
            variant="subtle"
            color="red"
            onClick={() => unlinkBank.mutate(bank.id)}
            loading={unlinkBank.isPending}
          >
            Unlink
          </Button>
        </Group>
      </Group>
    </Paper>
  )
}

export function BanksPage() {
  const { data: banks, isLoading, isError } = useBanks()

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>Banks</Title>
        <LinkBankButton />
      </Group>
      {isLoading ? (
        <Text>Loading banks…</Text>
      ) : isError ? (
        <Text role="alert" c="red">
          Failed to load banks.
        </Text>
      ) : banks && banks.length > 0 ? (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {banks.map((bank) => (
            <BankRow key={bank.id} bank={bank} />
          ))}
        </Stack>
      ) : (
        <Text c="dimmed">No banks linked yet.</Text>
      )}
    </Stack>
  )
}
