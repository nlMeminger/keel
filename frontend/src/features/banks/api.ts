import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { apiFetch } from '../../lib/api-client'
import { useJobPolling } from '../../hooks/use-job-polling'
import type { PaginatedResponse } from '../../lib/pagination'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import type { components } from '../../types/api'

export type LinkTokenResponse = components['schemas']['LinkTokenResponse']
export type Bank = components['schemas']['BankPublic']
export type BankCreateInput = components['schemas']['BankCreateRequest']

// `health` is a free-form string server-side (SPEC.md §5), not a real enum — this is just
// the fixed set the backend actually writes, for indexing the color/label maps below.
export type BankHealth = 'healthy' | 'needs_reauth' | 'error'

export const BANK_HEALTH_COLOR: Record<BankHealth, string> = {
  healthy: POSITIVE_COLOR,
  needs_reauth: NEGATIVE_COLOR,
  error: 'red',
}

export const BANK_HEALTH_LABEL: Record<BankHealth, string> = {
  healthy: 'Healthy',
  needs_reauth: 'Needs reauth',
  error: 'Error',
}

export function useBanks() {
  return useQuery({
    queryKey: ['banks'],
    queryFn: () => apiFetch<PaginatedResponse<Bank>>('/banks').then((r) => r.data),
  })
}

export function useCreateBank() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: BankCreateInput) =>
      apiFetch<{ data: Bank }>('/banks', { method: 'POST', body: JSON.stringify(input) }).then(
        (r) => r.data,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['banks'] }),
  })
}

export function useBank(bankId: string) {
  return useQuery({
    queryKey: ['banks', bankId],
    enabled: bankId !== '',
    queryFn: () => apiFetch<{ data: Bank }>(`/banks/${bankId}`).then((r) => r.data),
  })
}

export function useSyncBank() {
  return useMutation({
    mutationFn: (bankId: string) =>
      apiFetch<{ data: { id: string } }>(`/banks/${bankId}/sync`, { method: 'POST' }).then(
        (r) => r.data,
      ),
  })
}

/** Fetches a Link token for adding a new bank (API_SPEC.md §2) — the frontend's own
 * client_id/secret-free step before handing off to Plaid's Link UI. */
export function useCreateLinkToken() {
  return useMutation({
    mutationFn: () =>
      apiFetch<{ data: LinkTokenResponse }>('/plaid/link-token', { method: 'POST' }).then(
        (r) => r.data,
      ),
  })
}

/** Exchanges Link's public_token for a real bank connection (API_SPEC.md §2) — on success
 * the new Bank (with its initial accounts/holdings already pulled) exists server-side, so
 * this just needs to invalidate the banks and accounts lists for them to show up. */
export function useExchangeToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (publicToken: string) =>
      apiFetch<{ data: Bank }>('/plaid/exchange-token', {
        method: 'POST',
        body: JSON.stringify({ public_token: publicToken }),
      }).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['banks'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
    },
  })
}

export function useUnlinkBank() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (bankId: string) => apiFetch(`/banks/${bankId}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['banks'] }),
  })
}

/** Triggers a bank sync, polls the returned job via the shared job-polling contract
 * (API_SPEC.md §16), and refreshes the banks and accounts once it completes. Shared between BanksPage's
 * per-row sync button and BankDetailPage's header sync button so the polling/invalidation logic
 * lives in one place. */
export function useBankSync(bankId: string) {
  const queryClient = useQueryClient()
  const syncBank = useSyncBank()
  const [jobId, setJobId] = useState<string | null>(null)
  const job = useJobPolling(jobId)

  useEffect(() => {
    if (job.data?.status === 'succeeded') {
      queryClient.invalidateQueries({ queryKey: ['banks'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      setJobId(null)
    }
  }, [job.data?.status, queryClient])

  const isPolling =
    jobId !== null && job.data?.status !== 'succeeded' && job.data?.status !== 'failed'

  return {
    sync: () => syncBank.mutate(bankId, { onSuccess: (data) => setJobId(data.id) }),
    isSyncing: syncBank.isPending || isPolling,
    syncError: job.data?.status === 'failed' ? (job.data.error ?? 'Sync failed.') : null,
  }
}
