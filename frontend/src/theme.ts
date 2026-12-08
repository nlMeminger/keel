import {
  createTheme,
  NativeSelect,
  NumberInput,
  PasswordInput,
  Select,
  Textarea,
  TextInput,
} from '@mantine/core'

const bodyFontStack = "'Inter', system-ui, 'Segoe UI', Roboto, sans-serif"
const headingFontStack = "'Space Grotesk', 'Inter', system-ui, sans-serif"

// `required` otherwise renders a visible "*" inside the <label>, which turns its
// accessible text into "Email *" and breaks exact getByLabelText('Email') queries.
// The native `required` attribute still applies; this only drops the asterisk.
const noAsterisk = { defaultProps: { withAsterisk: false } }

// "Modern Dark" palette (picked from the design canvas): indigo-blue accent,
// near-black neutrals. Light mode still works — it just uses Mantine's default
// gray scale for surfaces, only the accent and fonts carry over.
export const theme = createTheme({
  primaryColor: 'accent',
  defaultRadius: 'lg',
  fontFamily: bodyFontStack,
  headings: { fontFamily: headingFontStack, fontWeight: '700' },
  colors: {
    accent: [
      '#EEF1FF',
      '#DCE2FF',
      '#C0CBFF',
      '#A3B4FF',
      '#8AA0FF',
      '#6C8CFF',
      '#5577F2',
      '#4363DB',
      '#3652C0',
      '#2B43A0',
    ],
    dark: [
      '#C9CDD6',
      '#ABB0BC',
      '#8B909C',
      '#6B7180',
      '#4B505C',
      '#363A44',
      '#262932',
      '#1C1F26',
      '#171920',
      '#13151A',
    ],
  },
  components: {
    TextInput: TextInput.extend(noAsterisk),
    PasswordInput: PasswordInput.extend(noAsterisk),
    NumberInput: NumberInput.extend(noAsterisk),
    Textarea: Textarea.extend(noAsterisk),
    NativeSelect: NativeSelect.extend(noAsterisk),
    Select: Select.extend(noAsterisk),
  },
})
