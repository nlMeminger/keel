import { IconBuildingBank, IconCreditCard, IconTrendingUp, IconWallet } from '@tabler/icons-react'
import type { ComponentType } from 'react'

export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'investment',
  'loan',
  'mortgage',
  'student_loan',
] as const

export type AccountType = (typeof ACCOUNT_TYPES)[number]

export const DETAIL_FIELDS: Record<
  AccountType,
  { key: string; label: string; required?: boolean }[]
> = {
  checking: [{ key: 'overdraft_limit', label: 'Overdraft limit' }],
  savings: [{ key: 'interest_rate', label: 'Interest rate (%)' }],
  credit_card: [
    { key: 'credit_limit', label: 'Credit limit', required: true },
    { key: 'apr', label: 'APR (%)' },
  ],
  investment: [{ key: 'account_subtype', label: 'Subtype (e.g. brokerage, 401k)' }],
  loan: [
    { key: 'principal', label: 'Principal', required: true },
    { key: 'interest_rate', label: 'Interest rate (%)' },
    { key: 'term_months', label: 'Term (months)' },
  ],
  mortgage: [
    { key: 'principal', label: 'Principal', required: true },
    { key: 'interest_rate', label: 'Interest rate (%)' },
    { key: 'term_months', label: 'Term (months)' },
    { key: 'escrow_balance', label: 'Escrow balance' },
  ],
  student_loan: [
    { key: 'principal', label: 'Principal', required: true },
    { key: 'interest_rate', label: 'Interest rate (%)' },
    { key: 'servicer', label: 'Servicer' },
  ],
}

export const ACCOUNT_GROUP_ORDER = ['Banking', 'Credit', 'Investments', 'Loans'] as const

export const ACCOUNT_TYPE_META: Record<
  AccountType,
  { icon: ComponentType<{ size?: number }>; color: string; group: string }
> = {
  checking: { icon: IconWallet, color: 'accent', group: 'Banking' },
  savings: { icon: IconWallet, color: 'accent', group: 'Banking' },
  credit_card: { icon: IconCreditCard, color: 'orange', group: 'Credit' },
  investment: { icon: IconTrendingUp, color: 'teal', group: 'Investments' },
  loan: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
  mortgage: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
  student_loan: { icon: IconBuildingBank, color: 'gray', group: 'Loans' },
}

export const LIABILITY_ACCOUNT_TYPES = new Set<AccountType>([
  'credit_card',
  'loan',
  'mortgage',
  'student_loan',
])
