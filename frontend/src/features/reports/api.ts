import { useQuery } from '@tanstack/react-query'
import { apiFetch } from '../../lib/api-client'
import type { PaginatedResponse } from '../../lib/pagination'
import type { components } from '../../types/api'
import { type DateRange, rangeGranularity } from './periods'

export type NetWorthHistoryPoint = components['schemas']['NetWorthHistoryPoint']
export type CashFlowPoint = components['schemas']['CashFlowPoint']
export type SpendingByCategoryRow = components['schemas']['SpendingByCategoryRow']
export type CreditHealthResponse = components['schemas']['CreditHealthResponse']
export type HoldingPerformance = components['schemas']['HoldingPerformance']

/** A report's query string for these dates, with rows that suit how long the range is. */
function rangeQuery(range: DateRange): string {
  return new URLSearchParams({
    date_from: range.from,
    date_to: range.to,
    granularity: rangeGranularity(range),
  }).toString()
}

export function useNetWorthHistory(range: DateRange) {
  return useQuery({
    queryKey: ['reports', 'net-worth-history', range],
    queryFn: () =>
      apiFetch<PaginatedResponse<NetWorthHistoryPoint>>(
        `/reports/net-worth-history?${rangeQuery(range)}`,
      ).then((r) => r.data),
  })
}

export function useCashFlow(range: DateRange) {
  return useQuery({
    queryKey: ['reports', 'cash-flow', range],
    queryFn: () =>
      apiFetch<PaginatedResponse<CashFlowPoint>>(`/reports/cash-flow?${rangeQuery(range)}`).then(
        (r) => r.data,
      ),
  })
}

export function useSpendingByCategory(range: DateRange) {
  return useQuery({
    queryKey: ['reports', 'spending-by-category', range],
    queryFn: () =>
      apiFetch<PaginatedResponse<SpendingByCategoryRow>>(
        `/reports/spending-by-category?date_from=${range.from}&date_to=${range.to}`,
      ).then((r) => r.data),
  })
}

export function useCreditHealth(range: DateRange) {
  return useQuery({
    queryKey: ['reports', 'credit-health', range],
    queryFn: () =>
      apiFetch<{ data: CreditHealthResponse }>(`/reports/credit-health?${rangeQuery(range)}`).then(
        (r) => r.data,
      ),
  })
}

export function useInvestments() {
  return useQuery({
    queryKey: ['reports', 'investments'],
    queryFn: () =>
      apiFetch<PaginatedResponse<HoldingPerformance>>('/reports/investments').then((r) => r.data),
  })
}
