import {
  Badge,
  Button,
  Group,
  Modal,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconCalendarRepeat } from '@tabler/icons-react'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR } from '../../lib/semantic-colors'
import {
  useCreateRecurringTransaction,
  useDeleteRecurringTransaction,
  useRecordPayment,
  useRecurringTransactions,
  useUpdateRecurringTransaction,
  type RecurringTransaction,
} from './api'

const FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly'] as const

function CreateRecurringForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const createRecurring = useCreateRecurringTransaction()
  const [name, setName] = useState('')
  const [amountExpected, setAmountExpected] = useState('')
  const [frequency, setFrequency] = useState<(typeof FREQUENCIES)[number]>('monthly')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createRecurring.mutate(
      { name, amount_expected: amountExpected, frequency, is_bill: false },
      {
        onSuccess: () => {
          setName('')
          setAmountExpected('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add recurring transaction</Button>
      <Modal opened={opened} onClose={close} title="Add recurring transaction">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <MoneyInput
            label="Expected amount"
            value={amountExpected}
            onChange={setAmountExpected}
            required
          />
          <NativeSelect
            label="Frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as (typeof FREQUENCIES)[number])}
            data={FREQUENCIES.map((f) => ({ value: f, label: f }))}
          />
          <Button type="submit" loading={createRecurring.isPending}>
            Create recurring transaction
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function RecurringRow({ recurring }: { recurring: RecurringTransaction }) {
  const updateRecurring = useUpdateRecurringTransaction()
  const deleteRecurring = useDeleteRecurringTransaction()
  const recordPayment = useRecordPayment()
  const [paymentAmount, setPaymentAmount] = useState(recurring.amount_expected)

  function handleRecordPayment(event: React.FormEvent) {
    event.preventDefault()
    recordPayment.mutate({
      id: recurring.id,
      input: { amount: paymentAmount, date: new Date().toISOString().slice(0, 10) },
    })
  }

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      <Stack gap="xs">
        <Group justify="space-between">
          <Group gap="sm">
            <ThemeIcon variant="light" color="gray" size="md" radius="md">
              <IconCalendarRepeat size={16} />
            </ThemeIcon>
            <Text fw={500}>{recurring.name}</Text>
            {recurring.is_bill && <Badge color={NEGATIVE_COLOR}>Bill</Badge>}
          </Group>
          <Button
            size="sm"
            variant="subtle"
            color="red"
            onClick={() => deleteRecurring.mutate(recurring.id)}
            loading={deleteRecurring.isPending}
          >
            Remove
          </Button>
        </Group>
        <Text size="sm" c="dimmed">
          {formatCurrency(recurring.amount_expected)} / {recurring.frequency} — last paid{' '}
          {recurring.last_paid_date ?? 'never'}
        </Text>
        <Group gap="xs">
          <Button
            size="xs"
            variant="light"
            onClick={() =>
              updateRecurring.mutate({
                id: recurring.id,
                input: { is_bill: !recurring.is_bill },
              })
            }
          >
            {recurring.is_bill ? 'Unmark as bill' : 'Mark as bill'}
          </Button>
        </Group>
        <Group component="form" onSubmit={handleRecordPayment} gap="xs">
          <MoneyInput
            aria-label={`Payment amount for ${recurring.name}`}
            value={paymentAmount}
            onChange={setPaymentAmount}
            required
            style={{ flex: 1 }}
          />
          <Button type="submit" size="sm" loading={recordPayment.isPending}>
            Record payment
          </Button>
        </Group>
      </Stack>
    </Paper>
  )
}

export function RecurringTransactionsPage() {
  const { data: recurring, isLoading, isLoadingError, refetch } = useRecurringTransactions()

  return (
    <Stack>
      <Title order={1}>Recurring transactions</Title>
      <CreateRecurringForm />
      {isLoadingError ? (
        <LoadError what="recurring transactions" onRetry={refetch} />
      ) : isLoading || !recurring ? (
        <Text>Loading recurring transactions…</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {recurring.map((row) => (
            <RecurringRow key={row.id} recurring={row} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
