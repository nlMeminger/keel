import { Button, Stack, Text } from '@mantine/core'
import { type LinkedBank, useCreateLinkToken, useExchangeToken } from './api'
import { useOpenPlaidLink } from './use-open-plaid-link'

/** "Link a bank" entry point (ROADMAP 7.9) — fetches a Link token, hands it to Plaid's own
 * Link UI, then exchanges the public_token it returns for a real bank connection. */
export function LinkBankButton({ onLinked }: { onLinked: (bank: LinkedBank) => void }) {
  const createLinkToken = useCreateLinkToken()
  const exchangeToken = useExchangeToken()

  useOpenPlaidLink(createLinkToken.data?.link_token, (publicToken) => {
    if (publicToken) exchangeToken.mutate(publicToken, { onSuccess: onLinked })
  })

  const error = createLinkToken.isError
    ? 'Failed to start linking a bank.'
    : exchangeToken.isError
      ? 'Failed to link that bank.'
      : null

  return (
    <Stack gap={4}>
      <Button
        onClick={() => createLinkToken.mutate()}
        loading={createLinkToken.isPending || exchangeToken.isPending}
      >
        Link a bank
      </Button>
      {error && (
        <Text role="alert" c="red" size="sm">
          {error}
        </Text>
      )}
    </Stack>
  )
}
