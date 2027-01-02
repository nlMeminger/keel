import {
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconPlus } from '@tabler/icons-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { ApiError } from '../../lib/api-client'
import { formatCurrency } from '../../lib/format-currency'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import { useBanks, useCreateBank } from '../banks/api'
import {
  ACCOUNT_GROUP_ORDER,
  ACCOUNT_TYPE_META,
  ACCOUNT_TYPES,
  DETAIL_FIELDS,
  LIABILITY_ACCOUNT_TYPES,
  type AccountType,
} from './account-types'
import {
  type Account,
  type AccountCreateInput,
  type AccountUpdateInput,
  useAccounts,
  useCreateAccount,
  useDeactivateAccount,
  useReactivateAccount,
  useUpdateAccount,
} from './api'
import { HoldingsSection } from './HoldingsSection'

const NEW_BANK_SENTINEL = '__new__'

function CreateAccountForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const { data: banks } = useBanks()
  const createAccount = useCreateAccount()
  const createBank = useCreateBank()
  const [name, setName] = useState('')
  const [accountType, setAccountType] = useState<AccountType>('checking')
  const [balance, setBalance] = useState('0')
  const [detail, setDetail] = useState<Record<string, string>>({})
  const [bankId, setBankId] = useState('')
  const [newBankName, setNewBankName] = useState('')

  function handleDetailChange(key: string, value: string) {
    setDetail((prev) => ({ ...prev, [key]: value }))
  }

  function resetForm() {
    setName('')
    setBalance('0')
    setDetail({})
    setBankId('')
    setNewBankName('')
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const numericDetail: Record<string, number | string> = {}
    for (const field of DETAIL_FIELDS[accountType]) {
      const raw = detail[field.key]
      if (raw === undefined || raw === '') continue
      numericDetail[field.key] =
        field.key === 'servicer' || field.key === 'account_subtype' ? raw : Number(raw)
    }
    const resolvedBankId =
      bankId === NEW_BANK_SENTINEL
        ? (await createBank.mutateAsync({ name: newBankName })).id
        : bankId
    const input: AccountCreateInput = {
      name,
      account_type: accountType,
      balance,
      detail: numericDetail,
      bank_id: resolvedBankId,
    }
    createAccount.mutate(input, {
      onSuccess: () => {
        resetForm()
        close()
      },
    })
  }

  const bankOptions = [
    { value: '', label: 'Select a bank…' },
    ...(banks ?? []).map((bank) => ({
      value: bank.id,
      label: (bank.is_plaid_linked ? bank.institution_name : bank.name) ?? 'Bank',
    })),
    { value: NEW_BANK_SENTINEL, label: '+ Create new bank…' },
  ]

  const error = createAccount.isError
    ? createAccount.error instanceof ApiError
      ? createAccount.error.message
      : 'Failed to create account.'
    : createBank.isError
      ? 'Failed to create the new bank.'
      : null

  return (
    <>
      <Button leftSection={<IconPlus size={16} />} onClick={open}>
        Add account
      </Button>
      <Modal opened={opened} onClose={close} title="Add account">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <NativeSelect
            label="Type"
            value={accountType}
            onChange={(e) => {
              setAccountType(e.target.value as AccountType)
              setDetail({})
            }}
            data={ACCOUNT_TYPES.map((type) => ({ value: type, label: type }))}
          />
          <MoneyInput label="Balance" value={balance} onChange={setBalance} required />
          {DETAIL_FIELDS[accountType].map((field) =>
            field.isMoney ? (
              <MoneyInput
                key={field.key}
                label={field.label}
                value={detail[field.key] ?? ''}
                onChange={(value) => handleDetailChange(field.key, value)}
                required={field.required}
              />
            ) : (
              <TextInput
                key={field.key}
                label={field.label}
                value={detail[field.key] ?? ''}
                onChange={(e) => handleDetailChange(field.key, e.target.value)}
                required={field.required}
              />
            ),
          )}
          <NativeSelect
            label="Bank"
            value={bankId}
            onChange={(e) => setBankId(e.target.value)}
            data={bankOptions}
            required
          />
          {bankId === NEW_BANK_SENTINEL && (
            <TextInput
              label="New bank name"
              placeholder="e.g. Local Credit Union"
              value={newBankName}
              onChange={(e) => setNewBankName(e.target.value)}
              required
            />
          )}
          {error && (
            <Text role="alert" c="red" size="sm">
              {error}
            </Text>
          )}
          <Button type="submit" loading={createAccount.isPending || createBank.isPending}>
            Create account
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

/** Edit form for one account. It is only on the page while editing, so each time Edit is opened
 * it starts from the values shown at that moment. */
function EditAccountForm({ account, onClose }: { account: Account; onClose: () => void }) {
  const updateAccount = useUpdateAccount()
  // Kept as it was on opening: `account` itself can be refreshed while the form is open.
  const [original] = useState(account)
  const [name, setName] = useState(original.name)
  const [balance, setBalance] = useState(original.balance)

  /** Sends only what the user changed, so a balance that was updated elsewhere in the meantime
   * isn't put back. */
  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const input: AccountUpdateInput = {}
    if (name !== original.name) input.name = name
    if (Number(balance) !== Number(original.balance)) input.balance = balance
    if (Object.keys(input).length === 0) {
      onClose()
      return
    }
    updateAccount.mutate({ id: account.id, input }, { onSuccess: onClose })
  }

  return (
    <Stack component="form" gap="xs" onSubmit={handleSubmit}>
      <Group>
        <TextInput
          aria-label="Account name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        {account.is_plaid_linked ? (
          // A linked account's balance comes from the bank, so the API refuses changes to it.
          <Text fw={600}>{formatCurrency(account.balance)}</Text>
        ) : (
          <MoneyInput aria-label="Account balance" value={balance} onChange={setBalance} required />
        )}
        <Button size="sm" type="submit" loading={updateAccount.isPending}>
          Save
        </Button>
        <Button size="sm" variant="subtle" onClick={onClose}>
          Cancel
        </Button>
      </Group>
      {updateAccount.isError && (
        <Text role="alert" c="red" size="sm" style={{ overflowWrap: 'anywhere' }}>
          {updateAccount.error instanceof ApiError
            ? updateAccount.error.message
            : 'Failed to save the account.'}
        </Text>
      )}
    </Stack>
  )
}

export function AccountRow({ account }: { account: Account }) {
  const deactivateAccount = useDeactivateAccount()
  const reactivateAccount = useReactivateAccount()
  // Left behind by unlinking its bank. Nothing would update it, so the API won't reactivate it.
  const bankUnlinked = !account.is_active && account.is_plaid_linked && !account.bank_id
  const [editing, setEditing] = useState(false)
  const meta = ACCOUNT_TYPE_META[account.account_type as AccountType]
  const Icon = meta.icon

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      {editing ? (
        <EditAccountForm account={account} onClose={() => setEditing(false)} />
      ) : (
        <Group justify="space-between">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon variant="light" color={meta.color} size="lg" radius="md">
              <Icon size={18} />
            </ThemeIcon>
            <div>
              <Group gap="xs">
                <Text component={Link} to={`/accounts/${account.id}`} fw={600}>
                  {account.name}
                </Text>
                {!account.is_active && (
                  <Badge color="gray" variant="light">
                    deactivated
                  </Badge>
                )}
              </Group>
              <Text size="xs" c="dimmed" tt="capitalize">
                {account.account_type.replace('_', ' ')}
              </Text>
              {bankUnlinked && (
                <Text size="xs" c="dimmed">
                  Its bank was unlinked. <Link to="/banks">Link the bank again</Link> to turn this
                  account back on.
                </Text>
              )}
            </div>
          </Group>
          <Group gap="md">
            <Text fw={600}>{formatCurrency(account.balance)}</Text>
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
            {!account.is_active && !bankUnlinked && (
              <Button
                size="sm"
                variant="subtle"
                onClick={() => reactivateAccount.mutate(account.id)}
                loading={reactivateAccount.isPending}
              >
                Reactivate
              </Button>
            )}
          </Group>
        </Group>
      )}
      {reactivateAccount.isError && (
        <Text role="alert" c="red" size="sm">
          {reactivateAccount.error instanceof ApiError
            ? reactivateAccount.error.message
            : 'Failed to reactivate the account.'}
        </Text>
      )}
      {account.account_type === 'investment' && <HoldingsSection accountId={account.id} />}
    </Paper>
  )
}

export function AccountsPage() {
  const [showInactive, setShowInactive] = useState(false)
  const {
    data: accounts,
    isLoading,
    isLoadingError,
    refetch,
  } = useAccounts({ active: !showInactive })

  const totals = (accounts ?? []).reduce(
    (acc, account) => {
      const balance = Number(account.balance)
      if (LIABILITY_ACCOUNT_TYPES.has(account.account_type as AccountType)) {
        acc.liabilities += balance
      } else {
        acc.assets += balance
      }
      return acc
    },
    { assets: 0, liabilities: 0 },
  )

  const groups = ACCOUNT_GROUP_ORDER.map((group) => ({
    group,
    items: (accounts ?? []).filter(
      (account) => ACCOUNT_TYPE_META[account.account_type as AccountType].group === group,
    ),
  })).filter((g) => g.items.length > 0)

  return (
    <Stack>
      <Title order={1}>Accounts</Title>

      {accounts && accounts.length > 0 && (
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <Paper withBorder p="lg" radius="lg">
            <Text size="sm" c="dimmed">
              Total assets
            </Text>
            <Text size="xl" fw={700}>
              {formatCurrency(totals.assets)}
            </Text>
          </Paper>
          <Paper withBorder p="lg" radius="lg">
            <Text size="sm" c="dimmed">
              Total liabilities
            </Text>
            <Text size="xl" fw={700}>
              {formatCurrency(totals.liabilities)}
            </Text>
          </Paper>
          <Paper withBorder p="lg" radius="lg">
            <Text size="sm" c="dimmed">
              Net worth
            </Text>
            <Text size="xl" fw={700} c={POSITIVE_COLOR}>
              {formatCurrency(totals.assets - totals.liabilities)}
            </Text>
          </Paper>
        </SimpleGrid>
      )}

      <CreateAccountForm />
      <Checkbox
        label="Show deactivated accounts only"
        checked={showInactive}
        onChange={(e) => setShowInactive(e.target.checked)}
      />
      {isLoadingError ? (
        <LoadError what="accounts" onRetry={refetch} />
      ) : isLoading || !accounts ? (
        <Text>Loading accounts…</Text>
      ) : (
        <Stack gap="lg">
          {groups.map(({ group, items }) => (
            <Stack key={group} gap="xs">
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                {group}
              </Text>
              <Stack gap="sm" component="ul" style={{ padding: 0 }}>
                {items.map((account) => (
                  <AccountRow key={account.id} account={account} />
                ))}
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
    </Stack>
  )
}
