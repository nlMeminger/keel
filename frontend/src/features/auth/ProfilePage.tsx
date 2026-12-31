import { Button, Paper, Stack, Text, Title } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { ApiError } from '../../lib/api-client'
import { useMe, useUpdateMe } from './api'
import { UsernameInput } from './UsernameInput'

/** Lets a user set or change the username they can log in with instead of their email. */
export function ProfilePage() {
  const { data: user, isError } = useMe()
  const updateMe = useUpdateMe()
  // What has been typed since the last save, or null to show the saved username.
  const [draft, setDraft] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (draft === null) return
    updateMe.mutate({ username: draft }, { onSuccess: () => setDraft(null) })
  }

  if (isError) {
    return (
      <Text role="alert" c="red">
        Failed to load your profile.
      </Text>
    )
  }
  if (!user) {
    return <Text>Loading profile…</Text>
  }

  return (
    <Stack maw={400}>
      <Title order={1} size="h2">
        Profile
      </Title>
      <Paper withBorder shadow="sm" p="xl" radius="lg">
        <form onSubmit={handleSubmit}>
          <Stack>
            <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
              You can log in with your email, {user.email}, or with a username.
            </Text>
            <UsernameInput
              value={draft ?? user.username ?? ''}
              onChange={(username) => {
                setDraft(username)
                updateMe.reset() // The last save's message no longer describes the field.
              }}
              required
            />
            {updateMe.isError && (
              <Text role="alert" c="red" size="sm">
                {updateMe.error instanceof ApiError
                  ? updateMe.error.message
                  : 'Could not save username.'}
              </Text>
            )}
            {updateMe.isSuccess && (
              <Text role="status" size="sm">
                Username saved.
              </Text>
            )}
            <Button
              type="submit"
              loading={updateMe.isPending}
              disabled={draft === null || draft === (user.username ?? '')}
              fullWidth
            >
              Save
            </Button>
          </Stack>
        </form>
      </Paper>
    </Stack>
  )
}
