import { Button, Modal, NativeSelect, Stack, Text, TextInput } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useState } from 'react'
import { MoneyInput } from '../../components/MoneyInput'
import { useAccounts } from '../accounts/api'
import { useCategories } from '../categories/api'
import { useCreateTransaction } from './api'

/** "Add transaction" button and its dialog. With `accountId` the transaction goes to that account,
 * and the dialog doesn't ask for one. Otherwise it offers the manual accounts, because a linked
 * account's transactions come only from the bank. */
export function CreateTransactionForm({ accountId: fixedAccountId }: { accountId?: string }) {
  const [opened, { open, close }] = useDisclosure(false)
  const { data: accounts } = useAccounts({ active: true })
  const { data: categories } = useCategories('all')
  const createTransaction = useCreateTransaction()

  const manualAccounts = accounts?.filter((account) => !account.is_plaid_linked)

  const [accountId, setAccountId] = useState(fixedAccountId ?? '')
  const [categoryId, setCategoryId] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [date, setDate] = useState('')

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    createTransaction.mutate(
      {
        account_id: accountId,
        category_id: categoryId || null,
        amount,
        description,
        date,
        pending: false,
      },
      {
        onSuccess: () => {
          setAmount('')
          setDescription('')
          close()
        },
      },
    )
  }

  return (
    <>
      <Button
        onClick={() => {
          createTransaction.reset() // an error from last time
          open()
        }}
      >
        Add transaction
      </Button>
      <Modal opened={opened} onClose={close} title="Add transaction">
        {fixedAccountId === undefined && manualAccounts?.length === 0 ? (
          <Text>
            You have no manual accounts. Transactions on linked accounts come from the bank, so they
            can't be added by hand.
          </Text>
        ) : (
          <Stack component="form" onSubmit={handleSubmit}>
            {fixedAccountId === undefined && (
              <NativeSelect
                label="Account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
                data={[
                  { value: '', label: 'Select account…' },
                  ...(manualAccounts ?? []).map((account) => ({
                    value: account.id,
                    label: account.name,
                  })),
                ]}
              />
            )}
            <NativeSelect
              label="Category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              data={[
                { value: '', label: 'Uncategorized' },
                ...(categories ?? []).map((category) => ({
                  value: category.id,
                  label: category.primary_category,
                })),
              ]}
            />
            <MoneyInput
              signed
              label="Amount (positive = inflow, negative = outflow)"
              value={amount}
              onChange={setAmount}
              required
            />
            <TextInput
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
            <TextInput
              label="Date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            {createTransaction.isError && (
              <Text role="alert" c="red" size="sm" style={{ overflowWrap: 'anywhere' }}>
                Could not add the transaction: {createTransaction.error.message}
              </Text>
            )}
            <Button type="submit" loading={createTransaction.isPending}>
              Create transaction
            </Button>
          </Stack>
        )}
      </Modal>
    </>
  )
}
