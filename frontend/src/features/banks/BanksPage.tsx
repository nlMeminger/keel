import {
  Accordion,
  Anchor,
  Badge,
  Box,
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
import { useDisclosure, useSessionStorage } from '@mantine/hooks'
import { IconBuildingBank } from '@tabler/icons-react'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router-dom'
import { AccountLinkRow } from '../accounts/AccountLinkRow'
import { type Account, useAccounts } from '../accounts/api'
import {
  BANK_HEALTH_COLOR,
  BANK_HEALTH_LABEL,
  type Bank,
  type BankHealth,
  type LinkedBank,
  useBankSync,
  useBanks,
  useCreateBank,
  useUnlinkBank,
} from './api'
import { AccountMatching } from './AccountMatching'
import { LinkBankButton } from './LinkBankButton'
import { ReconnectButton } from './ReconnectButton'
import { RelinkNotice } from './RelinkNotice'

// Accordion value of the "No bank" group. Bank ids are UUIDs, so it can't clash with one.
const NO_BANK = 'no-bank'

function accountCountLabel(count: number) {
  return `${count} account${count === 1 ? '' : 's'}`
}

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

/** One card that opens to show its accounts. The icon, name and arrow are the tap area; `actions`,
 * `error` and `notice` sit outside it, so they stay visible while closed and never toggle the card.
 * `accounts` is undefined when they failed to load. */
function AccountGroup({
  value,
  name,
  summary,
  color,
  accounts,
  actions,
  error,
  notice,
  footer,
}: {
  value: string
  name: string
  summary: string
  color: string
  accounts: Account[] | undefined
  actions?: ReactNode
  error?: string | null
  notice?: ReactNode
  footer?: ReactNode
}) {
  return (
    <Paper withBorder radius="lg">
      <Accordion.Item value={value} style={{ borderBottom: 0 }}>
        {/* The actions drop below the tap area when there isn't room beside it. */}
        <Group gap={0} justify="flex-end">
          <Box flex="1 1 16rem" miw={0}>
            <Accordion.Control
              style={{ borderRadius: 'var(--mantine-radius-lg)' }}
              icon={
                <ThemeIcon variant="light" color={color} size="lg" radius="md">
                  <IconBuildingBank size={18} />
                </ThemeIcon>
              }
            >
              <Text component="span" display="block" fw={600}>
                {name}
              </Text>
              <Text component="span" display="block" size="sm" c="dimmed">
                {summary}
              </Text>
            </Accordion.Control>
          </Box>
          {actions && (
            <Group gap="xs" px="md" py="xs">
              {actions}
            </Group>
          )}
        </Group>
        {error && (
          <Text role="alert" c="red" size="sm" px="md" pb="sm">
            {error}
          </Text>
        )}
        {notice && (
          <Box px="md" pb="md">
            {notice}
          </Box>
        )}
        <Accordion.Panel>
          {accounts === undefined ? (
            <Text role="alert" c="red" size="sm">
              Failed to load accounts.
            </Text>
          ) : accounts.length === 0 ? (
            <Text c="dimmed" size="sm">
              No accounts at this bank yet.
            </Text>
          ) : (
            <Stack gap={4} component="ul" m={0} p={0}>
              {accounts.map((account) => (
                <AccountLinkRow key={account.id} account={account} />
              ))}
            </Stack>
          )}
          {footer}
        </Accordion.Panel>
      </Accordion.Item>
    </Paper>
  )
}

function BankSection({
  bank,
  accounts,
  justLinked,
}: {
  bank: Bank
  accounts: Account[] | undefined
  /** Set on the bank the user linked last, for as long as the page stays open. */
  justLinked: LinkedBank | null
}) {
  const { sync, isSyncing, syncError } = useBankSync(bank.id, justLinked?.sync_job_id)
  const unlinkBank = useUnlinkBank()
  const health = bank.health as BankHealth
  const statusColor = bank.is_plaid_linked ? BANK_HEALTH_COLOR[health] : 'gray'
  const lastSynced = bank.last_synced_at ? `last synced ${bank.last_synced_at}` : 'never synced'
  const count = accountCountLabel(bank.account_count)

  return (
    <AccountGroup
      value={bank.id}
      name={(bank.is_plaid_linked ? bank.institution_name : bank.name) ?? 'Bank'}
      summary={bank.is_plaid_linked ? `${count} · ${lastSynced}` : count}
      color={statusColor}
      accounts={accounts}
      error={unlinkBank.isError ? `Could not unlink: ${unlinkBank.error.message}` : syncError}
      notice={
        health === 'needs_relink' ? (
          <RelinkNotice bank={bank} />
        ) : bank.needs_account_match ? (
          <AccountMatching bank={bank} startOpen={justLinked !== null} onMatched={sync} />
        ) : (
          justLinked &&
          isSyncing && (
            <Text role="status" size="sm">
              Importing transactions. This can take a couple of minutes.
            </Text>
          )
        )
      }
      actions={
        <>
          <Badge color={statusColor} variant="light">
            {bank.is_plaid_linked ? BANK_HEALTH_LABEL[health] : 'Manual'}
          </Badge>
          {bank.is_plaid_linked && health === 'needs_reauth' && (
            <ReconnectButton bankId={bank.id} size="xs" onReconnected={sync} />
          )}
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
        </>
      }
      footer={
        <Anchor component={Link} to={`/banks/${bank.id}`} size="sm" mt="sm" display="inline-block">
          Bank details
        </Anchor>
      }
    />
  )
}

export function BanksPage() {
  const { data: banks, isLoading: banksLoading, isError } = useBanks()
  const { data: accounts, isLoading: accountsLoading } = useAccounts({ active: true })
  // Which cards are open, kept for the life of the browser tab so that coming back from an account
  // page finds them as they were. Read before the first paint, so open cards don't flash closed.
  const [openGroups, setOpenGroups] = useSessionStorage<string[]>({
    key: 'keel-banks-open',
    defaultValue: [],
    getInitialValueInEffect: false,
  })

  const [justLinked, setJustLinked] = useState<LinkedBank | null>(null)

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
          <LinkBankButton onLinked={setJustLinked} />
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
          {banks?.length === 0 && <Text c="dimmed">No banks yet.</Text>}
          <Accordion
            multiple
            keepMounted={false}
            order={2}
            value={openGroups}
            onChange={setOpenGroups}
          >
            <Stack gap="md">
              {banks?.map((bank) => (
                <BankSection
                  key={bank.id}
                  bank={bank}
                  justLinked={bank.id === justLinked?.id ? justLinked : null}
                  accounts={accounts && (accountsByBank.get(bank.id) ?? [])}
                />
              ))}
              {unassigned.length > 0 && (
                <AccountGroup
                  value={NO_BANK}
                  name="No bank"
                  summary={accountCountLabel(unassigned.length)}
                  color="gray"
                  accounts={unassigned}
                />
              )}
            </Stack>
          </Accordion>
        </>
      )}
    </Stack>
  )
}
