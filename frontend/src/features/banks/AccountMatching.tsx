import { Alert, Button, Modal, NativeSelect, Stack, Text } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useState } from 'react'
import { formatCurrency } from '../../lib/format-currency'
import {
  type AccountMatchOptions,
  type Bank,
  useAccountMatchOptions,
  useMatchAccounts,
} from './api'

type LinkedAccount = AccountMatchOptions['accounts'][number]
type PreviousAccount = AccountMatchOptions['previous_accounts'][number]

const NEW_ACCOUNT = 'new'

function fitting(account: LinkedAccount, previous: PreviousAccount[]) {
  return previous.filter((option) => option.account_type === account.account_type)
}

function describe({ name, balance, transaction_count, inactive_since }: PreviousAccount) {
  const transactions = `${transaction_count} transaction${transaction_count === 1 ? '' : 's'}`
  const until = inactive_since ? `, until ${inactive_since}` : ''
  return `${name}, ${formatCurrency(balance)}, ${transactions}${until}`
}

/** One question per account that could be an earlier one. An account with exactly one earlier
 * account of the same name starts on that answer; any other has to be answered. */
function AccountMatchForm({
  bankId,
  options,
  onMatched,
}: {
  bankId: string
  options: AccountMatchOptions
  onMatched: () => void
}) {
  const matchAccounts = useMatchAccounts(bankId)
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      options.accounts.map((account) => {
        const previous = fitting(account, options.previous_accounts)
        const sameName = previous.filter((option) => option.name === account.name)
        const answer = previous.length === 0 ? NEW_ACCOUNT : ''
        return [account.id, sameName.length === 1 ? sameName[0].id : answer]
      }),
    ),
  )

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    matchAccounts.mutate(
      options.accounts.map(({ id }) => ({
        account_id: id,
        previous_account_id: answers[id] === NEW_ACCOUNT ? null : answers[id],
      })),
      { onSuccess: onMatched },
    )
  }

  return (
    <Stack component="form" onSubmit={handleSubmit}>
      <Text size="sm">
        Choose the earlier account each one continues. It keeps its history, and transactions in
        both are merged into one. This can't be undone.
      </Text>
      {options.accounts.map((account) => {
        const previous = fitting(account, options.previous_accounts)
        if (previous.length === 0) return null
        return (
          <NativeSelect
            key={account.id}
            label={account.name}
            description={`Now ${formatCurrency(account.balance)}`}
            value={answers[account.id]}
            onChange={(e) => setAnswers({ ...answers, [account.id]: e.target.value })}
            required
            styles={{ label: { overflowWrap: 'anywhere' } }}
          >
            <option value="" disabled>
              Choose…
            </option>
            {previous.map((option) => (
              <option
                key={option.id}
                value={option.id}
                // An earlier account can only be continued by one account.
                disabled={
                  answers[account.id] !== option.id && Object.values(answers).includes(option.id)
                }
              >
                {describe(option)}
              </option>
            ))}
            <option value={NEW_ACCOUNT}>None of these, it's a new account</option>
          </NativeSelect>
        )
      })}
      {matchAccounts.isError && (
        <Text role="alert" c="red" size="sm">
          Could not save: {matchAccounts.error.message}
        </Text>
      )}
      <Button type="submit" loading={matchAccounts.isPending}>
        Save
      </Button>
    </Stack>
  )
}

/** Asks whether a bank's accounts are ones the user had before unlinking it. While the bank is
 * waiting for the answer this is a notice, which `startOpen` opens right after linking.
 * Otherwise it is a plain button, shown only where there is something to match, for a bank that
 * was relinked before this question existed. */
export function AccountMatching({
  bank,
  startOpen = false,
  onMatched,
}: {
  bank: Bank
  startOpen?: boolean
  onMatched: () => void
}) {
  const [opened, { open, close }] = useDisclosure(startOpen && bank.needs_account_match)
  const { data: options } = useAccountMatchOptions(bank.id)
  const canMatch = options?.accounts.some(
    (account) => fitting(account, options.previous_accounts).length > 0,
  )
  if (!options || (!canMatch && !bank.needs_account_match)) return null

  return (
    <>
      {bank.needs_account_match ? (
        <Alert color="yellow" title="Did you have these accounts before?">
          <Stack gap="xs" align="flex-start">
            <Text size="sm">Transactions are imported once you answer.</Text>
            <Button size="xs" onClick={open}>
              Review accounts
            </Button>
          </Stack>
        </Alert>
      ) : (
        <Button size="sm" variant="default" onClick={open} style={{ alignSelf: 'flex-start' }}>
          Match to earlier accounts
        </Button>
      )}
      <Modal opened={opened} onClose={close} title="Match to earlier accounts">
        <AccountMatchForm
          bankId={bank.id}
          options={options}
          onMatched={() => {
            close()
            onMatched()
          }}
        />
      </Modal>
    </>
  )
}
