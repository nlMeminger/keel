import { Button, Group, Text } from '@mantine/core'
import { useEffect } from 'react'
import type { PaginationMeta } from '../lib/pagination'

/** "Page 2 of 5" with Previous and Next buttons. Shows nothing when everything fits on one page. */
export function PageControls({
  pagination,
  onChange,
}: {
  pagination: PaginationMeta
  onChange: (page: number) => void
}) {
  const { page, total_pages: totalPages } = pagination

  // Removing the last item of the last page leaves the user on a page that no longer exists, which
  // the API answers with an empty list. Go back to the new last page.
  useEffect(() => {
    if (page > totalPages) onChange(totalPages)
  }, [page, totalPages, onChange])

  if (totalPages <= 1) return null

  return (
    <Group justify="space-between">
      <Text size="sm" c="dimmed">
        Page {page} of {totalPages}
      </Text>
      <Group gap="xs">
        <Button size="sm" variant="default" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <Button
          size="sm"
          variant="default"
          disabled={page >= totalPages}
          onClick={() => onChange(page + 1)}
        >
          Next
        </Button>
      </Group>
    </Group>
  )
}
