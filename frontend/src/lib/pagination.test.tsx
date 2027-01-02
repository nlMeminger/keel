import { QueryClient, QueryClientProvider, type UseQueryResult } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { useAccounts, useHoldings } from '../features/accounts/api'
import { useAssets } from '../features/assets/api'
import { useBanks } from '../features/banks/api'
import { useBudgets } from '../features/budgets/api'
import { useCategories } from '../features/categories/api'
import { useCategoryRules } from '../features/category-rules/api'
import { useGoals } from '../features/goals/api'
import { useMerchants } from '../features/merchants/api'
import { useRecurringTransactions } from '../features/recurring-transactions/api'
import { useSuggestedTransfers } from '../features/transactions/api'
import { server } from '../test/mocks/server'

const lists: [string, () => UseQueryResult<{ id: string }[]>, Record<string, string>][] = [
  ['/accounts', () => useAccounts({ active: true }), { active: 'true' }],
  ['/accounts/a1/holdings', () => useHoldings('a1'), {}],
  ['/assets', useAssets, {}],
  ['/banks', useBanks, {}],
  ['/budgets', useBudgets, {}],
  ['/categories', () => useCategories('custom'), { scope: 'custom' }],
  ['/category-rules', useCategoryRules, {}],
  ['/goals', useGoals, {}],
  ['/merchants', useMerchants, {}],
  ['/recurring-transactions', useRecurringTransactions, {}],
  ['/transactions', useSuggestedTransfers, { transfer_status: 'suggested' }],
]

describe('lists that load in full', () => {
  it.each(lists)('loads every page of %s and keeps its filters', async (path, useList, filters) => {
    server.use(
      http.get(`/api/v1${path}`, ({ request }) => {
        const { page, page_size, ...rest } = Object.fromEntries(new URL(request.url).searchParams)
        expect(page_size).toBe('200')
        expect(rest).toEqual(filters)
        return HttpResponse.json({
          data: [{ id: `item-${page}` }],
          pagination: { page: Number(page), page_size: 200, total_count: 3, total_pages: 3 },
        })
      }),
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(useList, { wrapper })

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data?.map((item) => item.id)).toEqual(['item-1', 'item-2', 'item-3'])
  })
})
