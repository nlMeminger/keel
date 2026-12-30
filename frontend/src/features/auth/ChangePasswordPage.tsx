import { Alert, Button, Paper, PasswordInput, Stack, Text, Title } from '@mantine/core'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError } from '../../lib/api-client'
import { useChangePassword, useMe } from './api'

export function ChangePasswordPage() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const navigate = useNavigate()
  const { data: user } = useMe()
  const changePassword = useChangePassword()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setConfirmError(null)
    if (newPassword !== confirmPassword) {
      setConfirmError('New passwords do not match.')
      return
    }
    changePassword.mutate(
      { current_password: currentPassword, new_password: newPassword },
      { onSuccess: () => navigate('/') },
    )
  }

  return (
    <Stack maw={400}>
      <Title order={1} size="h2">
        Change password
      </Title>
      {user?.must_change_password && (
        <Alert color="yellow" title="Password change required">
          Your password was reset and must be changed before you can continue.
        </Alert>
      )}
      <Paper withBorder shadow="sm" p="xl" radius="lg">
        <form onSubmit={handleSubmit}>
          <Stack>
            <PasswordInput
              label="Current password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.currentTarget.value)}
              required
            />
            <PasswordInput
              label="New password"
              minLength={8}
              value={newPassword}
              onChange={(event) => setNewPassword(event.currentTarget.value)}
              required
            />
            <PasswordInput
              label="Confirm new password"
              minLength={8}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.currentTarget.value)}
              required
            />
            {confirmError && (
              <Text role="alert" c="red" size="sm">
                {confirmError}
              </Text>
            )}
            {changePassword.isError && (
              <Text role="alert" c="red" size="sm">
                {changePassword.error instanceof ApiError
                  ? changePassword.error.message
                  : 'Could not change password.'}
              </Text>
            )}
            <Button type="submit" loading={changePassword.isPending} fullWidth>
              Change password
            </Button>
          </Stack>
        </form>
      </Paper>
    </Stack>
  )
}
