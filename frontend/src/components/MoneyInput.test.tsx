import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '../test/render'
import { MoneyInput } from './MoneyInput'

/** A form holding one field, which also shows the plain value its parent would send. */
function Harness({ initial = '', signed }: { initial?: string; signed?: boolean }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <MoneyInput label="Amount" value={value} onChange={setValue} signed={signed} />
      <output>{value}</output>
    </>
  )
}

const field = () => screen.getByLabelText<HTMLInputElement>('Amount')
const plainValue = () => screen.getByRole('status').textContent

describe('MoneyInput', () => {
  it.each([
    ['1234567.89', '$1,234,567.89', '1234567.89'],
    ['-1500.5', '-$1,500.5', '-1500.5'],
    ['$1,200', '$1,200', '1200'],
    ['1.999', '$1.99', '1.99'],
  ])('typing %s shows %s and reports %s', async (typed, shown, plain) => {
    renderWithProviders(<Harness />)
    await userEvent.type(field(), typed)
    expect(field()).toHaveValue(shown)
    expect(plainValue()).toBe(plain)
  })

  it('accepts a pasted amount that is already formatted', async () => {
    renderWithProviders(<Harness />)
    await userEvent.click(field())
    await userEvent.paste('-$1,234.50')
    expect(field()).toHaveValue('-$1,234.50')
    expect(plainValue()).toBe('-1234.50')
  })

  it('shows an existing amount formatted, and is empty once cleared', async () => {
    renderWithProviders(<Harness initial="-18000.00" />)
    expect(field()).toHaveValue('-$18,000.00')
    expect(plainValue()).toBe('-18000.00')
    await userEvent.clear(field())
    expect(field()).toHaveValue('')
    expect(plainValue()).toBe('')
  })

  it('does not count a lone minus sign as an amount', async () => {
    renderWithProviders(<Harness />)
    await userEvent.type(field(), '-')
    expect(field()).toBeInvalid()
    await userEvent.type(field(), '5')
    expect(field()).toBeValid()
  })

  it('offers a keyboard with a minus key only where amounts can be negative', () => {
    const { unmount } = renderWithProviders(<Harness />)
    expect(field()).toHaveAttribute('inputmode', 'decimal')
    unmount()
    renderWithProviders(<Harness signed />)
    expect(field()).toHaveAttribute('inputmode', 'text')
  })
})
