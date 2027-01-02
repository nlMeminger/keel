import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { apiFetch } from '../../lib/api-client'
import { useJobPolling } from '../../hooks/use-job-polling'
import { fetchAllPages } from '../../lib/pagination'
import { NEGATIVE_COLOR, POSITIVE_COLOR } from '../../lib/semantic-colors'
import type { components } from '../../types/api'

export type LinkTokenResponse = components['schemas']['LinkTokenResponse']
export type Bank = components['schemas']['BankPublic']
export type LinkedBank = components['schemas']['ExchangeTokenResponse']
export type BankCreateInput = components['schemas']['BankCreateRequest']
export type AccountMatchOptions = components['schemas']['AccountMatchOptions']
export type AccountMatch = components['schemas']['AccountMatch']
type BankSyncResponse = components['schemas']['BankSyncResponse']

// `health` is a free-form string server-side (SPEC.md §5), not a real enum — this is just
// the fixed set the backend actually writes, for indexing the color/label maps below.
export type BankHealth = 'healthy' | 'needs_reauth' | 'needs_relink' | 'error'

export const BANK_HEALTH_COLOR: Record<BankHealth, string> = {
  healthy: POSITIVE_COLOR,
  needs_reauth: NEGATIVE_COLOR,
  needs_relink: NEGATIVE_COLOR,
  error: 'red',
}

export const BANK_HEALTH_LABEL: Record<BankHealth, string> = {
  healthy: 'Healthy',
  needs_reauth: 'Needs reauth',
  needs_relink: 'Needs relinking',
  error: 'Error',
}

export function useBanks() {
  return useQuery({
    queryKey: ['banks'],
    queryFn: () => fetchAllPages<Bank>('/banks'),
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
      apiFetch<{ data: BankSyncResponse }>(`/banks/${bankId}/sync`, { method: 'POST' }).then(
        (r) => r.data.job_id,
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

/** Fetches a Link token for logging in again to a bank that is already linked. */
export function useCreateUpdateLinkToken() {
  return useMutation({
    mutationFn: (bankId: string) =>
      apiFetch<{ data: LinkTokenResponse }>('/plaid/link-token/update', {
        method: 'POST',
        body: JSON.stringify({ bank_id: bankId }),
      }).then((r) => r.data),
  })
}

/** Has the backend ask Plaid for the bank's health, for after the user logged in to it again.
 * `onChecked` is part of the hook, not passed to `mutate`, because a healthy answer removes the
 * button that asked, and callbacks passed to `mutate` don't run after that. */
export function useCheckBankHealth(bankId: string, onChecked: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiFetch<{ data: Bank }>(`/banks/${bankId}/health-check`, { method: 'POST' }),
    onSuccess: () => {
      onChecked()
      queryClient.invalidateQueries({ queryKey: ['banks'] })
    },
  })
}

/** The bank's accounts, and the ones from unlinked banks they could continue. */
export function useAccountMatchOptions(bankId: string) {
  return useQuery({
    queryKey: ['banks', bankId, 'account-matches'],
    queryFn: () =>
      apiFetch<{ data: AccountMatchOptions }>(`/banks/${bankId}/account-matches`).then(
        (r) => r.data,
      ),
  })
}

export function useMatchAccounts(bankId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (matches: AccountMatch[]) =>
      apiFetch<{ data: Bank }>(`/banks/${bankId}/account-matches`, {
        method: 'POST',
        body: JSON.stringify({ matches }),
      }),
    // Merging moves transactions, holdings, rules and balances, so everything may have changed.
    onSuccess: () => queryClient.invalidateQueries(),
  })
}

/** Exchanges Link's public_token for a real bank connection (API_SPEC.md §2) — on success
 * the new Bank exists server-side, so this just needs to invalidate the banks and accounts
 * lists for them to show up. Its transactions are still being imported, by `sync_job_id`. */
export function useExchangeToken() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (publicToken: string) =>
      apiFetch<{ data: LinkedBank }>('/plaid/exchange-token', {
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
 * (API_SPEC.md §16), and refreshes the page's data once it ends. `syncError` covers all three
 * ways it can fail: the sync never starts, the job fails, or the job can't be checked.
 * `startedJobId` is a sync the backend has already started, to follow it the same way. Shared
 * between BanksPage's per-row sync button and BankDetailPage's header sync button so the
 * polling/invalidation logic lives in one place. */
export function useBankSync(bankId: string, startedJobId: string | null = null) {
  const queryClient = useQueryClient()
  const syncBank = useSyncBank()
  const [jobId, setJobId] = useState<string | null>(null)
  const job = useJobPolling(jobId)

  useEffect(() => {
    if (startedJobId !== null) setJobId(startedJobId)
  }, [startedJobId])

  useEffect(() => {
    if (job.data?.status === 'succeeded' || job.data?.status === 'failed') {
      // Transactions and balances feed most pages. A failed sync can have saved some of them
      // too, and can change the bank's health, e.g. to "Needs reauth".
      queryClient.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'job' })
    }
    if (job.data?.status === 'succeeded') setJobId(null)
  }, [job.data?.status, queryClient])

  const isPolling =
    jobId !== null &&
    !job.isError &&
    job.data?.status !== 'succeeded' &&
    job.data?.status !== 'failed'

  let syncError: string | null = null
  if (syncBank.isError) {
    syncError = `Sync could not start: ${syncBank.error.message}`
  } else if (job.data?.status === 'failed') {
    syncError = job.data.error ?? 'Sync failed.'
  } else if (job.isError) {
    syncError = 'Could not check on the sync. It may still finish in the background.'
  }

  return {
    sync: () => {
      setJobId(null) // drops the last sync's error while this one runs
      syncBank.mutate(bankId, { onSuccess: setJobId })
    },
    isSyncing: syncBank.isPending || isPolling,
    syncError,
  }
}
