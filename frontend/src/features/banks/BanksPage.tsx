import {
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconBuildingBank } from '@tabler/icons-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AccountRow } from '../accounts/AccountsPage'
import { type Account, useAccounts } from '../accounts/api'
import {
  BANK_HEALTH_COLOR,
  BANK_HEALTH_LABEL,
  type Bank,
  type BankHealth,
  useBankSync,
  useBanks,
  useCreateBank,
  useUnlinkBank,
} from './api'
import { LinkBankButton } from './LinkBankButton'

function AddBankManuallyModal() {
  const [opened, { open, close }] = useDisclosure(false)
  const createBank = useCreateBank()
  const [name, setName] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createBank.mutate(
      { name },
      {
        onSuccess: () => {
          setName('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button variant="default" onClick={open}>
        Add bank manually
      </Button>
      <Modal opened={opened} onClose={close} title="Add bank manually">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput
            label="Name"
            placeholder="e.g. Local Credit Union"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          {createBank.isError && (
            <Text role="alert" c="red" size="sm">
              Failed to create bank.
            </Text>
          )}
          <Button type="submit" loading={createBank.isPending}>
            Add bank
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function BankSection({ bank, accounts }: { bank: Bank; accounts: Account[] }) {
  const { sync, isSyncing, syncError } = useBankSync(bank.id)
  const unlinkBank = useUnlinkBank()
  const health = bank.health as BankHealth
  const displayName = bank.is_plaid_linked ? bank.institution_name : bank.name
  const statusColor = bank.is_plaid_linked ? BANK_HEALTH_COLOR[health] : 'gray'

  return (
    <Paper withBorder p="md" radius="lg">
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <Group gap="sm">
            <ThemeIcon variant="light" color={statusColor} size="lg" radius="md">
              <IconBuildingBank size={18} />
            </ThemeIcon>
            <Stack gap={2}>
              <Text component={Link} to={`/banks/${bank.id}`} fw={600}>
                {displayName}
              </Text>
              <Text size="sm" c="dimmed">
                {bank.account_count} account{bank.account_count === 1 ? '' : 's'}
                {bank.is_plaid_linked &&
                  ` · ${bank.last_synced_at ? `last synced ${bank.last_synced_at}` : 'never synced'}`}
              </Text>
              {syncError && (
                <Text role="alert" c="red" size="sm">
                  {syncError}
                </Text>
              )}
            </Stack>
          </Group>
          <Group gap="xs">
            <Badge color={statusColor} variant="light">
              {bank.is_plaid_linked ? BANK_HEALTH_LABEL[health] : 'Manual'}
            </Badge>
            {bank.is_plaid_linked && (
              <Button size="xs" variant="subtle" onClick={sync} loading={isSyncing}>
                Sync now
              </Button>
            )}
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
        {accounts.length > 0 && (
          <Stack gap="sm" component="ul" style={{ padding: 0 }}>
            {accounts.map((account) => (
              <AccountRow key={account.id} account={account} />
            ))}
          </Stack>
        )}
      </Stack>
    </Paper>
  )
}

export function BanksPage() {
  const { data: banks, isLoading: banksLoading, isError } = useBanks()
  const { data: accounts, isLoading: accountsLoading } = useAccounts({ active: true })

  const accountsByBank = new Map<string, Account[]>()
  const unassigned: Account[] = []
  for (const account of accounts ?? []) {
    if (account.bank_id) {
      const list = accountsByBank.get(account.bank_id) ?? []
      list.push(account)
      accountsByBank.set(account.bank_id, list)
    } else {
      unassigned.push(account)
    }
  }

  const isLoading = banksLoading || accountsLoading

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>Banks</Title>
        <Group gap="xs">
          <LinkBankButton />
          <AddBankManuallyModal />
        </Group>
      </Group>
      {isLoading ? (
        <Text>Loading banks…</Text>
      ) : isError ? (
        <Text role="alert" c="red">
          Failed to load banks.
        </Text>
      ) : (
        <>
          {banks && banks.length > 0 ? (
            <Stack gap="md">
              {banks.map((bank) => (
                <BankSection
                  key={bank.id}
                  bank={bank}
                  accounts={accountsByBank.get(bank.id) ?? []}
                />
              ))}
            </Stack>
          ) : (
            <Text c="dimmed">No banks yet.</Text>
          )}
          {unassigned.length > 0 && (
            <Stack gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                No bank
              </Text>
              <Stack gap="sm" component="ul" style={{ padding: 0 }}>
                {unassigned.map((account) => (
                  <AccountRow key={account.id} account={account} />
                ))}
              </Stack>
            </Stack>
          )}
        </>
      )}
    </Stack>
  )
}
