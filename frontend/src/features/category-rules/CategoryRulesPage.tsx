import {
  Button,
  Checkbox,
  Group,
  Modal,
  NativeSelect,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useState } from 'react'
import { useAccounts } from '../accounts/api'
import { useCategories } from '../categories/api'
import { LoadError } from '../../components/LoadError'
import { MoneyInput } from '../../components/MoneyInput'
import { useJobPolling } from '../../hooks/use-job-polling'
import { formatCurrency } from '../../lib/format-currency'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import {
  useApplyCategoryRules,
  useCreateCategoryRule,
  useDeleteCategoryRule,
  useUpdateCategoryRule,
  type CategoryRule,
  useCategoryRules,
} from './api'

function CreateRuleForm() {
  const [opened, { open, close }] = useDisclosure(false)
  const { data: categories } = useCategories('all')
  const { data: accounts } = useAccounts()
  const createRule = useCreateCategoryRule()
  const [merchantContains, setMerchantContains] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [accountId, setAccountId] = useState('')
  const [amountMin, setAmountMin] = useState('')
  const [amountMax, setAmountMax] = useState('')
  const [priority, setPriority] = useState('100')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createRule.mutate(
      {
        merchant_contains: merchantContains || null,
        amount_min: amountMin || null,
        amount_max: amountMax || null,
        account_id: accountId || null,
        category_id: categoryId,
        priority: Number(priority),
        active: true,
      },
      {
        onSuccess: () => {
          setMerchantContains('')
          setAmountMin('')
          setAmountMax('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button onClick={open}>Add rule</Button>
      <Modal opened={opened} onClose={close} title="Add category rule">
        <Stack component="form" onSubmit={handleSubmit}>
          <TextInput
            label="Description contains"
            placeholder="e.g. netflix"
            value={merchantContains}
            onChange={(e) => setMerchantContains(e.target.value)}
          />
          <NativeSelect
            label="Assign category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            data={[
              { value: '', label: 'Select a category' },
              ...(categories ?? []).map((category) => ({
                value: category.id,
                label: category.primary_category,
              })),
            ]}
            required
          />
          <NativeSelect
            label="Limit to account"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            data={[
              { value: '', label: 'Any account' },
              ...(accounts ?? []).map((account) => ({ value: account.id, label: account.name })),
            ]}
          />
          <Group grow>
            <MoneyInput signed label="Min amount" value={amountMin} onChange={setAmountMin} />
            <MoneyInput signed label="Max amount" value={amountMax} onChange={setAmountMax} />
            <TextInput
              label="Priority"
              type="number"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            />
          </Group>
          <Button type="submit" loading={createRule.isPending} disabled={!categoryId}>
            Create rule
          </Button>
        </Stack>
      </Modal>
    </>
  )
}

function RuleRow({ rule, categoryName }: { rule: CategoryRule; categoryName: string }) {
  const updateRule = useUpdateCategoryRule()
  const deleteRule = useDeleteCategoryRule()

  const conditions = [
    rule.merchant_contains && `description contains "${rule.merchant_contains}"`,
    rule.amount_min != null && `amount ≥ ${formatCurrency(rule.amount_min)}`,
    rule.amount_max != null && `amount ≤ ${formatCurrency(rule.amount_max)}`,
  ].filter(Boolean)

  return (
    <Paper component="li" withBorder p="md" radius="lg" style={{ listStyle: 'none' }}>
      <Group justify="space-between">
        <Stack gap={2}>
          <Text fw={500}>→ {categoryName}</Text>
          <Text size="sm" c="dimmed">
            {conditions.length > 0 ? conditions.join(', ') : 'Matches every transaction'} (priority{' '}
            {rule.priority})
          </Text>
        </Stack>
        <Group gap="xs">
          <Checkbox
            label="Active"
            checked={rule.active}
            onChange={(e) =>
              updateRule.mutate({ id: rule.id, input: { active: e.currentTarget.checked } })
            }
          />
          <Button
            size="sm"
            variant="subtle"
            color="red"
            onClick={() => deleteRule.mutate(rule.id)}
            loading={deleteRule.isPending}
          >
            Delete
          </Button>
        </Group>
      </Group>
    </Paper>
  )
}

function ApplyRulesSection() {
  const applyRules = useApplyCategoryRules()
  const [jobId, setJobId] = useState<string | null>(null)
  const { data: job, isError: isJobError } = useJobPolling(jobId)

  return (
    <Group>
      <Button
        variant="light"
        loading={applyRules.isPending}
        onClick={() => applyRules.mutate(undefined, { onSuccess: setJobId })}
      >
        Apply rules to uncategorized transactions
      </Button>
      {job?.status === 'succeeded' && <Text c={POSITIVE_COLOR}>Done — transactions updated.</Text>}
      {job?.status === 'failed' && <Text c="red">Failed: {job.error}</Text>}
      {isJobError ? (
        <Text c="red">Could not check whether the rules were applied.</Text>
      ) : (
        (job?.status === 'pending' || job?.status === 'running') && (
          <Text c="dimmed">Applying…</Text>
        )
      )}
    </Group>
  )
}

export function CategoryRulesPage() {
  const { data: categories } = useCategories('all')
  const { data: rules, isLoading, isLoadingError, refetch } = useCategoryRules()
  const categoryNames = new Map((categories ?? []).map((c) => [c.id, c.primary_category]))

  return (
    <Stack>
      <Title order={1}>Category rules</Title>
      <CreateRuleForm />
      <ApplyRulesSection />
      {isLoadingError ? (
        <LoadError what="category rules" onRetry={refetch} />
      ) : isLoading || !rules ? (
        <Text>Loading category rules…</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {rules.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              categoryName={categoryNames.get(rule.category_id) ?? ''}
            />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
