import type { Page } from '@playwright/test'
import type { SessionSummary, User } from '../src/features/auth/types'
import type { components } from '../src/types/api'

type Schemas = components['schemas']

// Made-up data chosen to stress the layout: a long name with spaces, a long run with nowhere to
// break (as bank descriptions and emails have), and seven-figure amounts.
export const LONG_NAME = 'Joint Household Emergency Savings and Everyday Spending Account'
const LONG_WORD = 'PAYMENTREFERENCE0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const LONG_EMAIL = 'a.very.long.example.address.for.layout.checks@subdomain.example.com'
const LONG_USERNAME = 'the.longest_username-allowed.x'
const AMOUNT = '-1234567.89'
const TIME = '2026-01-31T23:33:28.416760Z'
const DATE = '2026-01-31'
const ID = '3f2b8c1e-9d47-4a65-b0f3-7c5e1a2d4b68'
const stamps = { created_at: TIME, updated_at: TIME }

const user: User = {
  id: ID,
  email: LONG_EMAIL,
  username: LONG_USERNAME,
  name: LONG_NAME,
  timezone: 'UTC',
  role: 'admin',
  status: 'active',
  must_change_password: false,
  dashboard_layout: null,
  created_at: TIME,
}

const account = (id: string, name: string, account_type: string): Schemas['AccountPublic'] => ({
  id,
  name,
  account_type,
  balance: AMOUNT,
  detail: { account_subtype: LONG_WORD, servicer: LONG_WORD, credit_limit: AMOUNT },
  is_active: true,
  is_plaid_linked: true,
  bank_id: 'bank',
  ...stamps,
})

const accounts = [
  account('short', '360 Checking', 'checking'),
  account('word', LONG_WORD, 'student_loan'),
  account('investment', LONG_NAME, 'investment'),
  { ...account('manual', LONG_NAME, 'investment'), is_plaid_linked: false },
  { ...account('unassigned', LONG_NAME, 'credit_card'), bank_id: null, is_active: false },
  { ...account('deactivated', LONG_NAME, 'savings'), is_active: false },
]

const holding: Schemas['HoldingPublic'] = {
  id: ID,
  account_id: 'investment',
  security_id: null,
  symbol: 'LONGSYMBOL.EXCHANGE',
  name: LONG_NAME,
  quantity: '1234567.123456',
  cost_basis: AMOUNT,
  current_value: AMOUNT,
  source: 'manual',
  ...stamps,
}

// More than one page of it, so the paging buttons are on screen.
const balanceHistory: Schemas['MetricPublic'][] = Array.from({ length: 12 }, (_, index) => ({
  id: `${index}`,
  type: 'account_balance',
  value: AMOUNT,
  date: `2026-01-${31 - index}`,
  note: null,
  account_id: 'investment',
  asset_id: null,
  ...stamps,
}))

const bank = (id: string, name: string, health: string): Schemas['BankPublic'] => ({
  id,
  is_plaid_linked: true,
  name: null,
  institution_id: 'ins_1',
  institution_name: name,
  health,
  last_synced_at: TIME,
  account_count: 3,
  needs_account_match: true,
  created_at: TIME,
})

const matches: Schemas['AccountMatchOptions'] = {
  accounts: accounts.map(({ id, name, account_type, balance }) => ({
    id,
    name,
    account_type,
    balance,
  })),
  previous_accounts: accounts.map(({ id, account_type, balance }) => ({
    id: `previous-${id}`,
    name: LONG_WORD,
    account_type,
    balance,
    inactive_since: DATE,
    transaction_count: 1234567,
  })),
}

const category = (id: string, name: string): Schemas['CategoryPublic'] => ({
  id,
  owner_id: ID,
  primary_category: name,
  detailed_category: null,
  icon: null,
  color: null,
  ...stamps,
})

const transaction = (id: string, description: string): Schemas['TransactionPublic'] => ({
  id,
  account_id: 'short',
  category_id: 'name',
  merchant_id: null,
  amount: AMOUNT,
  description,
  notes: LONG_NAME,
  date: DATE,
  pending: true,
  is_transfer: true,
  paired_transaction_id: null,
  transfer_status: 'suggested',
  ...stamps,
})
const transactions = [
  transaction('name', LONG_NAME),
  // Not a transfer, so its category can be changed, and on a manual account, so it can be deleted.
  { ...transaction('word', LONG_WORD), is_transfer: false, account_id: 'manual' },
]

const budget = (id: string, category_id: string | null): Schemas['BudgetPublic'] => ({
  id,
  category_id,
  amount_limit: '1234567.89',
  period: 'monthly',
  start_date: DATE,
  spend_so_far: '7654321.99',
  ...stamps,
})
const budgets = [budget('overall', null), budget('name', 'name'), budget('word', 'word')]

const names = [LONG_NAME, LONG_WORD]

const goals: Schemas['SavingsGoalPublic'][] = names.map((name) => ({
  id: name,
  name,
  target_amount: '1234567.89',
  target_date: DATE,
  progress_amount: '7654321.99',
  ...stamps,
}))

const assets: Schemas['AssetPublic'][] = names.map((name) => ({
  id: name,
  name,
  asset_type: name,
  current_value: AMOUNT,
  ...stamps,
}))

const merchants: Schemas['MerchantPublic'][] = names.map((name) => ({
  id: name,
  name,
  aliases: names,
  ...stamps,
}))

const recurring: Schemas['RecurringTransactionPublic'][] = names.map((name) => ({
  id: name,
  name,
  amount_expected: AMOUNT,
  frequency: 'quarterly',
  account_id: null,
  category_id: null,
  merchant_id: null,
  next_due_date: DATE,
  last_paid_date: DATE,
  is_bill: true,
  ...stamps,
}))

const rules: Schemas['CategoryRulePublic'][] = ['name', 'word'].map((category_id) => ({
  id: category_id,
  merchant_contains: LONG_WORD,
  amount_min: AMOUNT,
  amount_max: AMOUNT,
  account_id: null,
  category_id,
  priority: 100,
  active: true,
  ...stamps,
}))

const notifications: Schemas['NotificationPublic'][] = names.map((title) => ({
  id: title,
  type: 'budget',
  title,
  body: `${LONG_NAME} ${LONG_WORD}`,
  related_type: null,
  related_id: null,
  read_at: null,
  created_at: TIME,
}))

const sessions: SessionSummary[] = names.map((user_agent, index) => ({
  id: user_agent,
  created_at: TIME,
  last_used_at: TIME,
  user_agent,
  is_current: index === 0,
}))

const adminUser: Schemas['AdminUserPublic'] = {
  id: ID,
  email: LONG_EMAIL,
  username: LONG_USERNAME,
  name: LONG_NAME,
  role: 'admin',
  status: 'active',
  plaid_enabled: true,
  plaid_monthly_call_limit: 1234567,
  plaid_calls_this_month: 1234567,
  must_change_password: false,
  linked_bank_count: 3,
  ...stamps,
  last_login_at: TIME,
}

const auditEntry: Schemas['AdminAuditLogPublic'] = {
  id: ID,
  admin_user_id: ID,
  action: 'user.plaid_access.update',
  target_type: 'user',
  target_id: ID,
  metadata: { reason: LONG_NAME, reference: LONG_WORD },
  created_at: TIME,
}

const dashboard: Schemas['DashboardSummary'] = {
  net_worth: AMOUNT,
  net_worth_delta: AMOUNT,
  this_month_inflow: '1234567.89',
  this_month_outflow: AMOUNT,
  recent_transactions: transactions,
  budgets,
  latest_credit_score: { value: '812', date: DATE, trend: 'up' },
}

const creditHealth: Schemas['CreditHealthResponse'] = {
  accounts: names.map((name) => ({
    account_id: name,
    name,
    balance: AMOUNT,
    credit_limit: '1234567.89',
    utilization: '0.87',
  })),
  overall_utilization: '0.87',
  credit_score_history: [{ date: DATE, value: '812' }],
}

const netWorthHistory: Schemas['NetWorthHistoryPoint'][] = [{ date: DATE, net_worth: AMOUNT }]
const cashFlow: Schemas['CashFlowPoint'][] = [
  { period_start: '2026-01-01', period_end: DATE, inflow: '1234567.89', outflow: AMOUNT },
]
const spending: Schemas['SpendingByCategoryRow'][] = names.map((name) => ({
  category_id: name,
  category_name: name,
  total: AMOUNT,
}))
const performance: Schemas['HoldingPerformance'][] = [{ ...holding, gain_loss: AMOUNT }]

const page = (data: unknown[]) => ({
  data,
  pagination: { page: 1, page_size: 25, total_count: data.length, total_pages: 1 },
})
// Lists that show a page at a time, with more pages on both sides so their buttons are on screen.
const middlePage = (data: unknown[]) => ({
  data,
  pagination: { page: 2, page_size: 25, total_count: 75, total_pages: 3 },
})
const one = (data: unknown) => ({ data })

// GET responses, keyed by path under /api/v1.
const responses: Record<string, unknown> = {
  '/auth/me': one(user),
  '/auth/sessions': one(sessions),
  '/accounts': page(accounts),
  '/accounts/investment': one(accounts[2]),
  '/accounts/investment/balance-history': page(balanceHistory),
  '/accounts/investment/holdings': page([holding]),
  '/accounts/manual': one(accounts[3]),
  '/accounts/manual/balance-history': page([]),
  '/accounts/manual/holdings': page([holding]),
  '/admin/audit-log': middlePage([auditEntry]),
  '/admin/users': middlePage([adminUser]),
  '/admin/users/user': one(adminUser),
  '/assets': page(assets),
  '/banks': page([
    bank('bank', LONG_NAME, 'healthy'),
    bank('word', LONG_WORD, 'needs_reauth'),
    bank('gone', LONG_WORD, 'needs_relink'),
  ]),
  '/banks/bank': one(bank('bank', LONG_WORD, 'needs_reauth')),
  '/banks/bank/account-matches': one(matches),
  '/banks/word/account-matches': one(matches),
  '/budgets': page(budgets),
  '/categories': page([category('name', LONG_NAME), category('word', LONG_WORD)]),
  '/category-rules': page(rules),
  '/dashboard/summary': one(dashboard),
  '/goals': page(goals),
  '/merchants': page(merchants),
  '/notifications': middlePage(notifications),
  '/recurring-transactions': page(recurring),
  '/reports/cash-flow': page(cashFlow),
  '/reports/credit-health': one(creditHealth),
  '/reports/investments': page(performance),
  '/reports/net-worth-history': page(netWorthHistory),
  '/reports/spending-by-category': page(spending),
  '/transactions': page(transactions),
}

/** Answers every API call the page makes with the data above. Writes fail with a long message,
 * so error states can be measured too, except the few whose success shows something new.
 * Returns the paths of any GETs nothing above covers, so a test can fail on them rather than
 * silently measuring an error page. */
export async function mockApi(page: Page): Promise<string[]> {
  const unhandled: string[] = []
  // Fonts and Plaid's script come from other sites, which a layout check shouldn't depend on.
  await page.route(/googleapis|gstatic|plaid\.com/, (route) => route.abort())
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace('/api/v1', '')
    if (path === '/auth/refresh') return route.fulfill({ json: one({ access_token: 'test' }) })
    if (path.endsWith('/reset-password')) {
      return route.fulfill({ json: one({ temporary_password: LONG_WORD }) })
    }
    if (request.method() !== 'GET') {
      const error = { code: 'conflict', message: `${LONG_NAME} ${LONG_WORD}` }
      return route.fulfill({ status: 409, json: { error } })
    }
    if (path in responses) return route.fulfill({ json: responses[path] })
    unhandled.push(path)
    return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: path } } })
  })
  return unhandled
}
