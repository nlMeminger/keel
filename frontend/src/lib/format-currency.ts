// The app stores no currency on accounts or transactions, so every amount is US dollars.
// 'negative' and 'exceptZero' leave the sign off anything that rounds to zero, so "-$0.00" never
// appears.
const usd = { style: 'currency', currency: 'USD' } as const
const plain = new Intl.NumberFormat('en-US', { ...usd, signDisplay: 'negative' })
const signed = new Intl.NumberFormat('en-US', { ...usd, signDisplay: 'exceptZero' })

/** Turns an amount from the API ("-1234.5") into display text ("-$1,234.50"). An amount with no
 * value shows as a dash. `plusSign` marks increases with a "+", for amounts that are a change. */
export function formatCurrency(
  amount: string | number | null | undefined,
  { plusSign = false }: { plusSign?: boolean } = {},
): string {
  if (amount === null || amount === undefined) return '—'
  return (plusSign ? signed : plain).format(Number(amount))
}
