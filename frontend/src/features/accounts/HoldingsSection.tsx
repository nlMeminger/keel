import { Button, Group, Paper, Stack, Text, TextInput, Title } from '@mantine/core'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { ApiError } from '../../lib/api-client'
import { formatCurrency } from '../../lib/format-currency'
import {
  type Holding,
  useCreateHolding,
  useDeleteHolding,
  useHoldings,
  useUpdateHolding,
} from './api'

/** One holding. "Set value" on a manual holding swaps the row's buttons for a small form. */
function HoldingRow({ holding, accountId }: { holding: Holding; accountId: string }) {
  const updateHolding = useUpdateHolding(accountId)
  const deleteHolding = useDeleteHolding(accountId)
  const [editing, setEditing] = useState(false)
  const [currentValue, setCurrentValue] = useState('')

  function startEditing() {
    setCurrentValue(holding.current_value ?? '')
    setEditing(true)
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault()
    updateHolding.mutate(
      { id: holding.id, input: { current_value: currentValue } },
      { onSuccess: () => setEditing(false) },
    )
  }

  return (
    <Paper withBorder p="sm" radius="sm">
      <Group justify="space-between">
        <Text size="sm">
          {holding.symbol} — {holding.quantity} units, cost basis{' '}
          {holding.cost_basis === null ? 'unknown' : formatCurrency(holding.cost_basis)}
          {holding.current_value && ` (current value ${formatCurrency(holding.current_value)})`}
        </Text>
        {editing && (
          <Group component="form" onSubmit={handleSave} gap="xs">
            <MoneyInput
              size="xs"
              aria-label={`Current value of ${holding.symbol}`}
              value={currentValue}
              onChange={setCurrentValue}
              required
              autoFocus
            />
            <Button type="submit" size="xs" loading={updateHolding.isPending}>
              Save
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </Group>
        )}
        {holding.source === 'manual' && !editing && (
          <Group gap="xs">
            <Button size="xs" variant="subtle" onClick={startEditing}>
              Set value
            </Button>
            <Button
              size="xs"
              variant="subtle"
              color="red"
              onClick={() => deleteHolding.mutate(holding.id)}
              loading={deleteHolding.isPending}
            >
              Remove
            </Button>
          </Group>
        )}
      </Group>
    </Paper>
  )
}

/** An investment account's holdings. A bank-linked account's come from the bank, and the API refuses
 * to add more, so it gets a note instead of the form. */
export function HoldingsSection({ accountId, isLinked }: { accountId: string; isLinked: boolean }) {
  const { data: holdings, isLoading, isLoadingError, refetch } = useHoldings(accountId)
  const createHolding = useCreateHolding(accountId)

  const [symbol, setSymbol] = useState('')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const [costBasis, setCostBasis] = useState('')

  function handleAdd(event: React.FormEvent) {
    event.preventDefault()
    createHolding.mutate(
      { symbol, name, quantity, cost_basis: costBasis },
      {
        onSuccess: () => {
          setSymbol('')
          setName('')
          setQuantity('')
          setCostBasis('')
        },
      },
    )
  }

  return (
    <Stack mt="md" pl="md" style={{ borderLeft: '2px solid var(--mantine-color-default-border)' }}>
      <Title order={4} size="h6">
        Holdings
      </Title>
      {isLinked ? (
        <Text size="sm" c="dimmed">
          These holdings come from your bank.
        </Text>
      ) : (
        <form onSubmit={handleAdd}>
          <Group align="flex-end">
            <TextInput
              placeholder="Symbol"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              required
            />
            <TextInput
              placeholder="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <TextInput
              placeholder="Quantity"
              type="number"
              step="0.000001"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
            <MoneyInput
              placeholder="Cost basis"
              value={costBasis}
              onChange={setCostBasis}
              required
            />
            <Button type="submit" loading={createHolding.isPending}>
              Add holding
            </Button>
          </Group>
        </form>
      )}
      {createHolding.isError && (
        <Text role="alert" c="red" size="sm">
          {createHolding.error instanceof ApiError
            ? createHolding.error.message
            : 'Failed to add holding.'}
        </Text>
      )}
      {isLoadingError ? (
        <LoadError what="holdings" onRetry={refetch} />
      ) : isLoading || !holdings ? (
        <Text>Loading holdings…</Text>
      ) : (
        <Stack gap="xs">
          {holdings.map((holding) => (
            <HoldingRow key={holding.id} holding={holding} accountId={accountId} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
