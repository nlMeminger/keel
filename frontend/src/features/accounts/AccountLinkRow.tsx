import { NavLink, Text, ThemeIcon } from '@mantine/core'
import { Link } from 'react-router-dom'
import { formatCurrency } from '../../lib/format-currency'
import { ACCOUNT_TYPE_META, type AccountType } from './account-types'
import type { Account } from './api'

/** Compact, read-only account row: icon, name, type and balance, all one link to the account's
 * page. For lists that only point at accounts; AccountRow is the one with Edit, Deactivate and
 * holdings. */
export function AccountLinkRow({ account }: { account: Account }) {
  const { icon: Icon, color } = ACCOUNT_TYPE_META[account.account_type as AccountType]

  return (
    <li style={{ listStyle: 'none' }}>
      <NavLink
        component={Link}
        to={`/accounts/${account.id}`}
        label={account.name}
        description={account.account_type.replace('_', ' ')}
        leftSection={
          <ThemeIcon variant="light" color={color} size="lg" radius="md">
            <Icon size={18} />
          </ThemeIcon>
        }
        rightSection={<Text fw={600}>{formatCurrency(account.balance)}</Text>}
        styles={{
          root: { borderRadius: 'var(--mantine-radius-md)' },
          label: { fontWeight: 600, overflowWrap: 'anywhere' },
          description: { textTransform: 'capitalize' },
        }}
      />
    </li>
  )
}
