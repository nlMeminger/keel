/** The dates a report covers, both included, as the API takes them (YYYY-MM-DD). */
export interface DateRange {
  from: string
  to: string
}

export type Period = keyof typeof PERIOD_LABELS
/** Every choice except a custom range, whose dates the user types in. */
export type PresetPeriod = Exclude<Period, 'custom'>

/** The choices in the order the picker lists them. */
export const PERIOD_LABELS = {
  this_week: 'This week',
  last_week: 'Last week',
  last_30_days: 'Last 30 days',
  this_month: 'This month',
  last_month: 'Last month',
  this_quarter: 'This quarter',
  last_quarter: 'Last quarter',
  this_year: 'This year',
  last_year: 'Last year',
  all_time: 'All time',
  custom: 'Custom range',
}

/** Where "All time" starts. The API moves it up to the user's first entry. */
const EARLIEST_DATE = '1970-01-01'

/** A date as YYYY-MM-DD in the user's own timezone. toISOString would give the UTC day. */
function toDateString(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** The dates a period covers. Weeks start on Monday, as they do in the API's weekly rows, and a
 * period that isn't over yet stops at today. */
export function periodRange(period: PresetPeriod, today: Date): DateRange {
  const year = today.getFullYear()
  const month = today.getMonth()
  const day = today.getDate()
  const monday = day - ((today.getDay() + 6) % 7)
  const quarter = month - (month % 3)
  // Date carries a month or day outside its usual range over: month -1 is last December, and day
  // 0 is the last day of the month before.
  const range = (from: Date, to: Date = today) => ({
    from: toDateString(from),
    to: toDateString(to),
  })

  switch (period) {
    case 'this_week':
      return range(new Date(year, month, monday))
    case 'last_week':
      return range(new Date(year, month, monday - 7), new Date(year, month, monday - 1))
    case 'last_30_days':
      return range(new Date(year, month, day - 29))
    case 'this_month':
      return range(new Date(year, month, 1))
    case 'last_month':
      return range(new Date(year, month - 1, 1), new Date(year, month, 0))
    case 'this_quarter':
      return range(new Date(year, quarter, 1))
    case 'last_quarter':
      return range(new Date(year, quarter - 3, 1), new Date(year, quarter, 0))
    case 'this_year':
      return range(new Date(year, 0, 1))
    case 'last_year':
      return range(new Date(year - 1, 0, 1), new Date(year, 0, 0))
    case 'all_time':
      return { from: EARLIEST_DATE, to: toDateString(today) }
  }
}

/** Whether a typed-in range can be looked up. A date field is empty until it is complete, and
 * reads as a year like 0002 while the year is being typed. */
export function isValidRange({ from, to }: DateRange): boolean {
  return from >= EARLIEST_DATE && from <= to
}

/** How much time each row of a report covers: days for up to two weeks, weeks for up to two
 * months, and months for anything longer. */
export function rangeGranularity({ from, to }: DateRange): 'day' | 'week' | 'month' {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
  if (days <= 14) return 'day'
  return days <= 62 ? 'week' : 'month'
}
