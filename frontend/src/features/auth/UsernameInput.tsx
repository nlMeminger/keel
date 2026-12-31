import { TextInput, type TextInputProps } from '@mantine/core'

type UsernameInputProps = Omit<TextInputProps, 'value' | 'onChange'> & {
  value: string
  onChange: (username: string) => void
}

/** Text field for choosing a username. The browser checks the format before submitting, using
 * the same rules as `Username` in backend/app/auth/schemas.py, which also lowercases it. */
export function UsernameInput({ onChange, ...props }: UsernameInputProps) {
  return (
    <TextInput
      label="Username"
      description="3 to 30 letters, numbers, dots, dashes or underscores. Capitals are ignored."
      pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,29}"
      title="3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter or number"
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      // Phone keyboards add a space after a suggested word, which the format check would refuse.
      onChange={(event) => onChange(event.currentTarget.value.trim())}
      {...props}
    />
  )
}
