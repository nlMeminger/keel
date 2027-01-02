import { apiFetch } from './api-client'

export interface PaginationMeta {
  page: number
  page_size: number
  total_count: number
  total_pages: number
}

export interface PaginatedResponse<T> {
  data: T[]
  pagination: PaginationMeta
}

// The most the API returns in one page (backend/app/dependencies.py).
const MAX_PAGE_SIZE = 200

/** Every item of a list. The API returns 25 by default, so this asks for the largest page and keeps
 * going until the last one. For lists that stay short; one that keeps growing shows a page at a
 * time with PageControls instead. */
export async function fetchAllPages<T>(
  path: string,
  filters: Record<string, string> = {},
): Promise<T[]> {
  const params = new URLSearchParams({ ...filters, page_size: String(MAX_PAGE_SIZE) })
  const items: T[] = []
  let totalPages = 1
  for (let page = 1; page <= totalPages; page++) {
    params.set('page', String(page))
    const response = await apiFetch<PaginatedResponse<T>>(`${path}?${params}`)
    items.push(...response.data)
    totalPages = response.pagination.total_pages
  }
  return items
}
