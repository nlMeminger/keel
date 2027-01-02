import { Text } from '@mantine/core'
import type { Bank } from './api'

/** Says what to do about a bank whose connection Plaid no longer has: logging in again can't
 * repair it, so it has to be linked anew. Shows nothing for any other bank. */
export function RelinkNotice({ bank }: { bank: Bank }) {
  if (bank.health !== 'needs_relink') return null
  return (
    <Text size="sm">
      This bank's connection was removed, so it can't update any more. Unlink it, then use "Link a
      bank" to add it again. Your accounts and transactions are kept, and you can match them to the
      new connection.
    </Text>
  )
}
