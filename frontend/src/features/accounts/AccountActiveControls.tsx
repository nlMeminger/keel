import { Button, Stack, Text } from '@mantine/core'
import { Link } from 'react-router-dom'
import { ApiError } from '../../lib/api-client'
import { type Account, useDeactivateAccount, useReactivateAccount } from './api'

/** Whether the account was left behind by unlinking its bank. Nothing would update it, so the API
 * won't reactivate it. */
function isBankUnlinked(account: Account) {
  return !account.is_active && account.is_plaid_linked && !account.bank_id
}

/** Says how to get an account back whose bank was unlinked. Shows nothing for any other. */
export function BankUnlinkedNote({ account }: { account: Account }) {
  if (!isBankUnlinked(account)) return null
  return (
    <Text size="xs" c="dimmed">
      Its bank was unlinked. <Link to="/banks">Link the bank again</Link> to turn this account back
      on.
    </Text>
  )
}

/** Deactivate for an active account, Reactivate for a deactivated one that can come back. */
export function ToggleActiveButton({ account }: { account: Account }) {
  const deactivateAccount = useDeactivateAccount()
  const reactivateAccount = useReactivateAccount()

  if (account.is_active) {
    return (
      <Button
        size="sm"
        variant="subtle"
        color="red"
        onClick={() => deactivateAccount.mutate(account.id)}
        loading={deactivateAccount.isPending}
      >
        Deactivate
      </Button>
    )
  }
  if (isBankUnlinked(account)) return null
  return (
    <Stack gap={4}>
      <Button
        size="sm"
        variant="subtle"
        onClick={() => reactivateAccount.mutate(account.id)}
        loading={reactivateAccount.isPending}
      >
        Reactivate
      </Button>
      {reactivateAccount.isError && (
        <Text role="alert" c="red" size="sm" style={{ overflowWrap: 'anywhere' }}>
          {reactivateAccount.error instanceof ApiError
            ? reactivateAccount.error.message
            : 'Failed to reactivate the account.'}
        </Text>
      )}
    </Stack>
  )
}
