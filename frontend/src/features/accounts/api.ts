import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetch } from '../../lib/api-client'
import type { PaginatedResponse } from '../../lib/pagination'
import type { components } from '../../types/api'

export type Account = components['schemas']['AccountPublic']
export type AccountCreateInput = components['schemas']['AccountCreateRequest']
export type AccountUpdateInput = components['schemas']['AccountUpdateRequest']
export type Holding = components['schemas']['HoldingPublic']
export type HoldingCreateInput = components['schemas']['HoldingCreateRequest']
export type HoldingUpdateInput = components['schemas']['HoldingUpdateRequest']

// The most the API returns in one page (backend/app/dependencies.py).
const MAX_PAGE_SIZE = 200

/** Every account matching the filters. The API pages its lists and returns 25 by default, so this
 * asks for the largest page and keeps going until the last one. */
export function useAccounts(filters: { type?: string; active?: boolean; bank_id?: string } = {}) {
  const params = new URLSearchParams({ page_size: String(MAX_PAGE_SIZE) })
  if (filters.type) params.set('type', filters.type)
  if (filters.active !== undefined) params.set('active', String(filters.active))
  if (filters.bank_id) params.set('bank_id', filters.bank_id)
  return useQuery({
    queryKey: ['accounts', filters],
    queryFn: async () => {
      const accounts: Account[] = []
      let totalPages = 1
      for (let page = 1; page <= totalPages; page++) {
        params.set('page', String(page))
        const response = await apiFetch<PaginatedResponse<Account>>(`/accounts?${params}`)
        accounts.push(...response.data)
        totalPages = response.pagination.total_pages
      }
      return accounts
    },
  })
}

export function useAccount(accountId: string) {
  return useQuery({
    queryKey: ['accounts', accountId],
    enabled: accountId !== '',
    queryFn: () => apiFetch<{ data: Account }>(`/accounts/${accountId}`).then((r) => r.data),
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

export function useHoldings(accountId: string | null) {
  return useQuery({
    queryKey: ['holdings', accountId],
    enabled: accountId !== null,
    queryFn: () =>
      apiFetch<PaginatedResponse<Holding>>(`/accounts/${accountId}/holdings`).then((r) => r.data),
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
