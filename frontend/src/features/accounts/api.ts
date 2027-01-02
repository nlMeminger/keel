import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../lib/api-client'
import { fetchAllPages } from '../../lib/pagination'
import type { components } from '../../types/api'

export type Account = components['schemas']['AccountPublic']
export type AccountCreateInput = components['schemas']['AccountCreateRequest']
export type AccountUpdateInput = components['schemas']['AccountUpdateRequest']
export type Holding = components['schemas']['HoldingPublic']
export type BalanceEntry = components['schemas']['MetricPublic']
export type HoldingCreateInput = components['schemas']['HoldingCreateRequest']
export type HoldingUpdateInput = components['schemas']['HoldingUpdateRequest']

/** Every account matching the filters. */
export function useAccounts(filters: { type?: string; active?: boolean; bank_id?: string } = {}) {
  const params: Record<string, string> = {}
  if (filters.type) params.type = filters.type
  if (filters.active !== undefined) params.active = String(filters.active)
  if (filters.bank_id) params.bank_id = filters.bank_id
  return useQuery({
    queryKey: ['accounts', filters],
    queryFn: () => fetchAllPages<Account>('/accounts', params),
  })
}

export function useAccount(accountId: string) {
  return useQuery({
    queryKey: ['accounts', accountId],
    enabled: accountId !== '',
    queryFn: () => apiFetch<{ data: Account }>(`/accounts/${accountId}`).then((r) => r.data),
  })
}

/** Every recorded balance of the account, newest first. A day can have several entries, and the
 * first one listed is that day's final balance. */
export function useBalanceHistory(accountId: string) {
  return useQuery({
    queryKey: ['accounts', accountId, 'balance-history'],
    queryFn: () =>
      apiFetch<{ data: BalanceEntry[] }>(`/accounts/${accountId}/balance-history`).then(
        (r) => r.data,
      ),
  })
}

export function useCreateAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AccountCreateInput) =>
      apiFetch<{ data: Account }>('/accounts', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
  })
}

export function useUpdateAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AccountUpdateInput }) =>
      apiFetch<{ data: Account }>(`/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
  })
}

export function useDeactivateAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/accounts/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
  })
}

export function useReactivateAccount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ data: Account }>(`/accounts/${id}/reactivate`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
  })
}

export function useHoldings(accountId: string | null) {
  return useQuery({
    queryKey: ['holdings', accountId],
    enabled: accountId !== null,
    queryFn: () => fetchAllPages<Holding>(`/accounts/${accountId}/holdings`),
  })
}

export function useCreateHolding(accountId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: HoldingCreateInput) =>
      apiFetch<{ data: Holding }>(`/accounts/${accountId}/holdings`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['holdings', accountId] }),
  })
}

export function useUpdateHolding(accountId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: HoldingUpdateInput }) =>
      apiFetch<{ data: Holding }>(`/accounts/${accountId}/holdings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['holdings', accountId] }),
  })
}

export function useDeleteHolding(accountId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/accounts/${accountId}/holdings/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['holdings', accountId] }),
  })
}
