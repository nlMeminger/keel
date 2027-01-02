import { Select, Text } from '@mantine/core'
import type { Category } from '../categories/api'
import { type Transaction, useUpdateTransaction } from './api'

/** A transaction's category, saved as soon as another one is picked. */
export function CategoryPicker({
  transaction,
  categories,
}: {
  transaction: Transaction
  categories: Category[] | undefined
}) {
  const updateTransaction = useUpdateTransaction()

  // A confirmed transfer stays out of every total whatever its category, so a change here would
  // look as if it made the transaction count again. "Undo transfer" on the row does that.
  if (transaction.is_transfer) {
    const category = categories?.find((c) => c.id === transaction.category_id)
    return <Text size="sm">{category?.primary_category}</Text>
  }

  // The new choice shows while it saves. If saving fails, the stored one comes back.
  const categoryId = updateTransaction.isPending
    ? updateTransaction.variables.input.category_id
    : transaction.category_id

  return (
    // Not a NativeSelect: with those, arrow keys can change the value, and so save, at every step.
    <Select
      size="xs"
      aria-label={`Category for ${transaction.description}`}
      allowDeselect={false}
      // The list is wider than the field, so longer names fit.
      comboboxProps={{ width: 260, position: 'bottom-start' }}
      disabled={!categories || updateTransaction.isPending}
      value={categoryId ?? ''}
      onChange={(value) =>
        updateTransaction.mutate({ id: transaction.id, input: { category_id: value || null } })
      }
      data={[
        { value: '', label: 'Uncategorized' },
        ...(categories ?? []).map((c) => ({ value: c.id, label: c.primary_category })),
      ]}
      error={updateTransaction.isError && `Could not save: ${updateTransaction.error.message}`}
    />
  )
}
