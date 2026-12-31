import { describe, expect, it } from 'vitest'
import { formatCurrency } from './format-currency'

describe('formatCurrency', () => {
  it.each([
    ['12345.67', '$12,345.67'],
    ['5000', '$5,000.00'],
    [5000, '$5,000.00'],
    ['-15.99', '-$15.99'],
    ['1234567.89', '$1,234,567.89'],
    ['0', '$0.00'],
    ['-0.00', '$0.00'],
    [-0.001, '$0.00'],
    [null, '—'],
    [undefined, '—'],
  ])('formats %s as %s', (amount, expected) => {
    expect(formatCurrency(amount)).toBe(expected)
  })

  it.each([
    ['250.00', '+$250.00'],
    ['-250.00', '-$250.00'],
    ['0.00', '$0.00'],
    ['-0.00', '$0.00'],
  ])('with a plus sign, formats %s as %s', (amount, expected) => {
    expect(formatCurrency(amount, { plusSign: true })).toBe(expected)
  })
})
