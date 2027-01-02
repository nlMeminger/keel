import {
  Badge,
  Button,
  Group,
  Modal,
  Paper,
  Progress,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconTarget } from '@tabler/icons-react'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { formatCurrency } from '../../lib/format-currency'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import { type Goal, useAddContribution, useCreateGoal, useDeleteGoal, useGoals } from './api'

function CreateGoalForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const createGoal = useCreateGoal()
  const [name, setName] = useState('')
  const [targetAmount, setTargetAmount] = useState('')
  const [targetDate, setTargetDate] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createGoal.mutate(
      { name, target_amount: targetAmount, target_date: targetDate || null },
      {
        onSuccess: () => {
          setName('')
          setTargetAmount('')
          setTargetDate('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add goal</Button>
      <Modal opened={opened} onClose={close} title="Add goal">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <MoneyInput
            label="Target amount"
            value={targetAmount}
            onChange={setTargetAmount}
            required
          />
          <TextInput
            label="Target date (optional)"
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
          />
          <Button type="submit" loading={createGoal.isPending}>
            Create goal
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function GoalRow({ goal }: { goal: Goal }) {
  const deleteGoal = useDeleteGoal()
  const addContribution = useAddContribution()
  const [amount, setAmount] = useState('')

  const target = Number(goal.target_amount)
  const progress = Number(goal.progress_amount)
  const percent = target > 0 ? Math.min(100, Math.round((progress / target) * 100)) : 0

  function handleContribute(event: React.FormEvent) {
    event.preventDefault()
    addContribution.mutate(
      { goalId: goal.id, input: { amount, date: new Date().toISOString().slice(0, 10) } },
      { onSuccess: () => setAmount('') },
    )
  }

  const reached = percent >= 100

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start">
          <Group gap="sm">
            <ThemeIcon variant="light" color={POSITIVE_COLOR} size="md" radius="md">
              <IconTarget size={16} />
            </ThemeIcon>
            <Text fw={500}>{goal.name}</Text>
          </Group>
          <Group gap="xs">
            {reached && (
              <Badge color={POSITIVE_COLOR} variant="light">
                Reached
              </Badge>
            )}
            <Button
              size="sm"
              variant="subtle"
              color="red"
              onClick={() => deleteGoal.mutate(goal.id)}
              loading={deleteGoal.isPending}
            >
              Delete
            </Button>
          </Group>
        </Group>
        <Text size="sm" c="dimmed">
          {formatCurrency(goal.progress_amount)} of {formatCurrency(goal.target_amount)} ({percent}
          %)
        </Text>
        <Progress value={percent} color={POSITIVE_COLOR} />
        <Group component="form" onSubmit={handleContribute} gap="xs">
          <MoneyInput
            placeholder="Contribution amount"
            value={amount}
            onChange={setAmount}
            required
            style={{ flex: 1 }}
          />
          <Button type="submit" size="sm" loading={addContribution.isPending}>
            Add contribution
          </Button>
        </Group>
      </Stack>
    </Paper>
  )
}

export function GoalsPage() {
  const { data: goals, isLoading, isLoadingError, refetch } = useGoals()

  return (
    <Stack>
      <Title order={1}>Savings goals</Title>
      <CreateGoalForm />
      {isLoadingError ? (
        <LoadError what="goals" onRetry={refetch} />
      ) : isLoading || !goals ? (
        <Text>Loading goals…</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {goals.map((goal) => (
            <GoalRow key={goal.id} goal={goal} />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
