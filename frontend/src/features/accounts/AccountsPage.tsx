import {
  Badge,
  Button,
  Checkbox,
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
import { IconBuildingBank, IconCreditCard, IconTrendingUp, IconWallet } from '@tabler/icons-react'
import { type ComponentType, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../../lib/api-client'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import { ACCOUNT_TYPES, DETAIL_FIELDS, type AccountType } from './account-types'
import {
  type Account,
  type AccountCreateInput,
  useAccounts,
  useCreateAccount,
  useDeactivateAccount,
  useUpdateAccount,
} from './api'
import { HoldingsSection } from './HoldingsSection'

const GROUP_ORDER = ['Banking', 'Credit', 'Investments', 'Loans'] as const

const ACCOUNT_TYPE_META: Record<
  AccountType,
  { icon: ComponentType<{ size?: number }>; color: string; group: string }
> = {
  checking: { icon: IconWallet, color: 'accent', group: 'Banking' },
  savings: { icon: IconWallet, color: 'accent', group: 'Banking' },
  credit_card: { icon: IconCreditCard, color: 'orange', group: 'Credit' },
  investment: { icon: IconTrendingUp, color: 'teal', group: 'Investments' },
  loan: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
  mortgage: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
  student_loan: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
}

const LIABILITY_TYPES = new Set<AccountType>(['credit_card', 'loan', 'mortgage', 'student_loan'])

function CreateAccountForm() {
  const createAccount = useCreateAccount()
  const [name, setName] = useState('')
  const [accountType, setAccountType] = useState<AccountType>('checking')
  const [balance, setBalance] = useState('0')
  const [detail, setDetail] = useState<Record<string, string>>({})

  function handleDetailChange(key: string, value: string) {
    setDetail((prev) => ({ ...prev, [key]: value }))
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const numericDetail: Record<string, number | string> = {}
    for (const field of DETAIL_FIELDS[accountType]) {
      const raw = detail[field.key]
      if (raw === undefined || raw === '') continue
      numericDetail[field.key] =
        field.key === 'servicer' || field.key === 'account_subtype' ? raw : Number(raw)
    }
    const input: AccountCreateInput = {
      name,
      account_type: accountType,
      balance,
      detail: numericDetail,
    }
    createAccount.mutate(input, {
      onSuccess: () => {
        setName('')
        setBalance('0')
        setDetail({})
      },
    })
  }

  return (
    <Paper withBorder p="lg" radius="lg" component="form" onSubmit={handleSubmit}>
      <Stack>
        <Title order={2} size="h4">
          Add account
        </Title>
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
        <TextInput
          label="Balance"
          type="number"
          step="0.01"
          value={balance}
          onChange={(e) => setBalance(e.target.value)}
          required
        />
        {DETAIL_FIELDS[accountType].map((field) => (
          <TextInput
            key={field.key}
            label={field.label}
            value={detail[field.key] ?? ''}
            onChange={(e) => handleDetailChange(field.key, e.target.value)}
            required={field.required}
          />
        ))}
        {createAccount.isError && (
          <Text role="alert" c="red" size="sm">
            {createAccount.error instanceof ApiError
              ? createAccount.error.message
              : 'Failed to create account.'}
          </Text>
        )}
        <Button type="submit" loading={createAccount.isPending}>
          Add account
        </Button>
      </Stack>
    </Paper>
  )
}

export function AccountRow({ account }: { account: Account }) {
  const updateAccount = useUpdateAccount()
  const deactivateAccount = useDeactivateAccount()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(account.name)
  const [balance, setBalance] = useState(account.balance)
  const meta = ACCOUNT_TYPE_META[account.account_type as AccountType]
  const Icon = meta.icon

  function handleSave() {
    updateAccount.mutate(
      { id: account.id, input: { name, balance } },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      {editing ? (
        <Group>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} />
          <TextInput
            type="number"
            step="0.01"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
          />
          <Button size="sm" onClick={handleSave} loading={updateAccount.isPending}>
            Save
          </Button>
          <Button size="sm" variant="subtle" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </Group>
      ) : (
        <Group justify="space-between" wrap="nowrap">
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
            </div>
          </Group>
          <Group gap="md" wrap="nowrap">
            <Text fw={600}>{account.balance}</Text>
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
        </Group>
      )}
      {account.account_type === 'investment' && <HoldingsSection accountId={account.id} />}
    </Paper>
  )
}

export function AccountsPage() {
  const [showInactive, setShowInactive] = useState(false)
  const { data: accounts, isLoading } = useAccounts({ active: !showInactive })

  const totals = (accounts ?? []).reduce(
    (acc, account) => {
      const balance = Number(account.balance)
      if (LIABILITY_TYPES.has(account.account_type as AccountType)) {
        acc.liabilities += balance
      } else {
        acc.assets += balance
      }
      return acc
    },
    { assets: 0, liabilities: 0 },
  )

  const groups = GROUP_ORDER.map((group) => ({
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
              {totals.assets.toFixed(2)}
            </Text>
          </Paper>
          <Paper withBorder p="lg" radius="lg">
            <Text size="sm" c="dimmed">
              Total liabilities
            </Text>
            <Text size="xl" fw={700}>
              {totals.liabilities.toFixed(2)}
            </Text>
          </Paper>
          <Paper withBorder p="lg" radius="lg">
            <Text size="sm" c="dimmed">
              Net worth
            </Text>
            <Text size="xl" fw={700} c={POSITIVE_COLOR}>
              {(totals.assets - totals.liabilities).toFixed(2)}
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
      {isLoading || !accounts ? (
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
