import { Button, Group, Text } from '@mantine/core'

/**
 * Shown in place of a page or section whose data could not be loaded. Pair it with a query's
 * `isLoadingError`, which stays false when a background refresh fails, so data that is already
 * on screen is kept. Trying again puts the query back in its loading state.
 */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => unknown }) {
  return (
    <Group role="alert" gap="sm">
      <Text c="red">Failed to load {what}.</Text>
      <Button size="xs" variant="light" onClick={() => onRetry()}>
        Try again
      </Button>
    </Group>
  )
}
