import { useEffect } from 'react'
import { usePlaidLink } from 'react-plaid-link'

/** Opens Plaid's own Link UI as soon as there is a Link token. Plaid Link only becomes `ready`
 * once it has a non-empty token, so opening it waits on that here rather than wiring a token
 * straight into a button's onClick. */
export function useOpenPlaidLink(
  token: string | undefined,
  onSuccess: (publicToken: string | null) => void,
) {
  const { open, ready } = usePlaidLink({ token: token ?? '', onSuccess })

  useEffect(() => {
    if (ready && token) open()
  }, [ready, token, open])
}
