import { TextInput, type TextInputProps } from '@mantine/core'
import { NumericFormat } from 'react-number-format'

interface MoneyInputProps extends Omit<
  TextInputProps,
  'value' | 'defaultValue' | 'onChange' | 'type'
> {
  /** The amount as the API sends and accepts it: a plain decimal string, or '' when empty. */
  value: string
  onChange: (value: string) => void
  /** Set for amounts that are commonly negative. The phone keypad with only digits has no minus
   * key, so these fields get the full keyboard. */
  signed?: boolean
}

/** Text field for a dollar amount. Shows "$" and commas while typing, and hands the parent the
 * plain decimal. Built on react-number-format, as Mantine's own NumberInput is: that one always
 * uses the digits-only keypad, which leaves no way to type a negative amount on an iPhone. */
export function MoneyInput({ value, onChange, signed = false, ...props }: MoneyInputProps) {
  return (
    <NumericFormat
      {...props}
      customInput={TextInput}
      prefix="$"
      thousandSeparator=","
      decimalScale={2}
      inputMode={signed ? 'text' : 'decimal'}
      // Stops a form being submitted with just a minus sign.
      pattern=".*\d.*"
      title="Enter an amount"
      value={value}
      valueIsNumericString
      onValueChange={(values) => onChange(values.value)}
    />
  )
}
