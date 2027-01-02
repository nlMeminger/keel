import { describe, expect, it } from 'vitest'
import { isValidRange, periodRange, type PresetPeriod, rangeGranularity } from './periods'

describe('periodRange', () => {
  // Saturday, and early enough in the year that every "last" period is in the year before.
  const newYear = new Date(2027, 0, 2, 23, 30)
  // Sunday, the last day of its week, just after a leap day.
  const march = new Date(2028, 2, 5, 0, 30)

  it.each<[PresetPeriod, Date, string, string]>([
    ['this_week', newYear, '2026-12-28', '2027-01-02'],
    ['last_week', newYear, '2026-12-21', '2026-12-27'],
    ['last_30_days', newYear, '2026-12-04', '2027-01-02'],
    ['this_month', newYear, '2027-01-01', '2027-01-02'],
    ['last_month', newYear, '2026-12-01', '2026-12-31'],
    ['this_quarter', newYear, '2027-01-01', '2027-01-02'],
    ['last_quarter', newYear, '2026-10-01', '2026-12-31'],
    ['this_year', newYear, '2027-01-01', '2027-01-02'],
    ['last_year', newYear, '2026-01-01', '2026-12-31'],
    ['all_time', newYear, '1970-01-01', '2027-01-02'],
    ['this_week', march, '2028-02-28', '2028-03-05'],
    ['last_week', march, '2028-02-21', '2028-02-27'],
    ['last_month', march, '2028-02-01', '2028-02-29'],
    ['this_quarter', march, '2028-01-01', '2028-03-05'],
  ])('%s on %s is %s to %s', (period, today, from, to) => {
    expect(periodRange(period, today)).toEqual({ from, to })
  })
})

it('splits short ranges into days, medium ones into weeks and long ones into months', () => {
  expect(rangeGranularity({ from: '2026-12-21', to: '2026-12-27' })).toBe('day')
  expect(rangeGranularity({ from: '2026-12-01', to: '2026-12-14' })).toBe('day')
  expect(rangeGranularity({ from: '2026-12-01', to: '2026-12-15' })).toBe('week')
  expect(rangeGranularity({ from: '2026-07-01', to: '2026-08-31' })).toBe('week')
  expect(rangeGranularity({ from: '2026-10-01', to: '2026-12-31' })).toBe('month')
})

it('only accepts a complete range that starts on or before its end', () => {
  expect(isValidRange({ from: '2026-12-01', to: '2026-12-01' })).toBe(true)
  expect(isValidRange({ from: '2026-12-02', to: '2026-12-01' })).toBe(false)
  expect(isValidRange({ from: '', to: '2026-12-01' })).toBe(false)
  expect(isValidRange({ from: '2026-12-01', to: '' })).toBe(false)
  expect(isValidRange({ from: '0002-12-01', to: '2026-12-01' })).toBe(false)
})
