import { Anchor, Button, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError } from '../../lib/api-client'
import { useLogin } from './api'

export function LoginPage() {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const navigate = useNavigate()
  const login = useLogin()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    login.mutate(
      { identifier, password },
      {
        onSuccess: () => navigate('/'),
      },
    )
  }

  return (
    <Stack align="center" justify="center" mih="100vh" p="md">
      <Paper withBorder shadow="sm" p="xl" radius="lg" w="100%" maw={360}>
        <Title order={1} size="h2" ta="center" mb="lg">
          Log in
        </Title>
        <form onSubmit={handleSubmit}>
          <Stack>
            <TextInput
              label="Email or username"
              type="text"
              autoComplete="username"
              // Phones capitalize the first letter of a plain text field, and email lookup is
              // case-sensitive.
              autoCapitalize="none"
              spellCheck={false}
              value={identifier}
              onChange={(event) => setIdentifier(event.currentTarget.value)}
              required
            />
            <PasswordInput
              label="Password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              required
            />
            {login.isError && (
              <Text role="alert" c="red" size="sm">
                {login.error instanceof ApiError ? login.error.message : 'Login failed.'}
              </Text>
            )}
            <Button type="submit" loading={login.isPending} fullWidth>
              Log in
            </Button>
          </Stack>
        </form>
        <Text size="sm" ta="center" mt="md">
          No account?{' '}
          <Anchor component={Link} to="/register">
            Register
          </Anchor>
        </Text>
      </Paper>
    </Stack>
  )
}
