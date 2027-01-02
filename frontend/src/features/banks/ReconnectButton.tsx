import { Button, Stack, Text } from '@mantine/core'
import { useCheckBankHealth, useCreateUpdateLinkToken } from './api'
import { useOpenPlaidLink } from './use-open-plaid-link'

/** Lets the user log in again to a bank that needs it. Plaid keeps the same connection, so
 * unlike linking there is no token to exchange: the bank's health is checked again, which also
 * works without webhooks, and `onReconnected` runs so the page can start a sync. */
export function ReconnectButton({
  bankId,
  size,
  onReconnected,
}: {
  bankId: string
  size: 'xs' | 'sm'
  onReconnected: () => void
}) {
  const createLinkToken = useCreateUpdateLinkToken()
  const checkHealth = useCheckBankHealth(bankId, onReconnected)
  useOpenPlaidLink(createLinkToken.data?.link_token, () => checkHealth.mutate())

  const error = createLinkToken.error ?? checkHealth.error

  return (
    <Stack gap={4}>
      <Button
        size={size}
        onClick={() => createLinkToken.mutate(bankId)}
        loading={createLinkToken.isPending || checkHealth.isPending}
      >
        Reconnect
      </Button>
      {error && (
        <Text role="alert" c="red" size="sm">
          Could not reconnect: {error.message}
        </Text>
      )}
    </Stack>
  )
}
