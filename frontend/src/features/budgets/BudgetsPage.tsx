import {
  Badge,
  Button,
  Group,
  Modal,
  NativeSelect,
  Paper,
  Progress,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconChartPie } from '@tabler/icons-react'
import { useState } from 'react'
import { useCategories } from '../categories/api'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { formatCurrency } from '../../lib/format-currency'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import { type Budget, useBudgets, useCreateBudget, useDeleteBudget } from './api'

function CreateBudgetForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const { data: categories } = useCategories('all')
  const createBudget = useCreateBudget()
  const [categoryId, setCategoryId] = useState('')
  const [amountLimit, setAmountLimit] = useState('')
  const [startDate, setStartDate] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createBudget.mutate(
      { category_id: categoryId || null, amount_limit: amountLimit, start_date: startDate },
      {
        onSuccess: () => {
          setAmountLimit('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add budget</Button>
      <Modal opened={opened} onClose={close} title="Add budget">
        <Stack component="form" onSubmit={handleSubmit}>
          <NativeSelect
            label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            data={[
              { value: '', label: 'Overall (all spending)' },
              ...(categories ?? []).map((category) => ({
                value: category.id,
                label: category.primary_category,
              })),
            ]}
          />
          <MoneyInput
            label="Monthly limit"
            value={amountLimit}
            onChange={setAmountLimit}
            required
          />
          <TextInput
            label="Start date"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
          <Button type="submit" loading={createBudget.isPending}>
            Create budget
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function BudgetRow({ budget, categoryName }: { budget: Budget; categoryName: string }) {
  const deleteBudget = useDeleteBudget()
  const limit = Number(budget.amount_limit)
  const spent = Number(budget.spend_so_far)
  const percent = limit > 0 ? Math.round((spent / limit) * 100) : 0
  const overBudget = percent >= 100
  const isOverall = budget.category_id === null
  const statusColor = overBudget ? NEGATIVE_COLOR : POSITIVE_COLOR

  return (
    <Paper
      component="li"
      withBorder
      p={isOverall ? 'lg' : 'md'}
      radius="lg"
      style={{ listStyle: 'none' }}
    >
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start">
          <Group gap="sm">
            <ThemeIcon
              variant="light"
              color={statusColor}
              size={isOverall ? 'lg' : 'md'}
              radius="md"
            >
              <IconChartPie size={isOverall ? 20 : 16} />
            </ThemeIcon>
            <Text fw={isOverall ? 700 : 500} size={isOverall ? 'lg' : 'sm'}>
              {categoryName}
            </Text>
          </Group>
          <Group gap="xs">
            <Badge color={statusColor} variant="light">
              {overBudget ? 'Over budget' : 'On track'}
            </Badge>
            <Button
              size="sm"
              variant="subtle"
              color="red"
              onClick={() => deleteBudget.mutate(budget.id)}
              loading={deleteBudget.isPending}
            >
              Delete
            </Button>
          </Group>
        </Group>
        <Text size="sm" c="dimmed">
          {formatCurrency(budget.spend_so_far)} of {formatCurrency(budget.amount_limit)} spent (
          {percent}%)
        </Text>
        <Progress
          value={Math.min(100, percent)}
          color={statusColor}
          size={isOverall ? 'md' : 'sm'}
        />
      </Stack>
    </Paper>
  )
}

export function BudgetsPage() {
  const { data: categories } = useCategories('all')
  const { data: budgets, isLoading, isLoadingError, refetch } = useBudgets()
  const categoryNames = new Map((categories ?? []).map((c) => [c.id, c.primary_category]))

  return (
    <Stack>
      <Title order={1}>Budgets</Title>
      <CreateBudgetForm />
      {isLoadingError ? (
        <LoadError what="budgets" onRetry={refetch} />
      ) : isLoading || !budgets ? (
        <Text>Loading budgets…</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {budgets.map((budget) => (
            <BudgetRow
              key={budget.id}
              budget={budget}
              categoryName={
                budget.category_id ? (categoryNames.get(budget.category_id) ?? '') : 'Overall'
              }
            />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
