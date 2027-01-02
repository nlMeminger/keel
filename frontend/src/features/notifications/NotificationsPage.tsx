import { Button, Checkbox, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconBell } from '@tabler/icons-react'
import { useState } from 'react'
import { LoadError } from '../../components/LoadError'
import { PageControls } from '../../components/PageControls'
import { POSITIVE_COLOR } from '../../lib/semantic-colors'
import {
  useDismissNotification,
  useNotifications,
  useSetNotificationRead,
  type Notification,
} from './api'

function NotificationRow({ notification }: { notification: Notification }) {
  const setRead = useSetNotificationRead()
  const dismiss = useDismissNotification()
  const isRead = notification.read_at !== null

  return (
    <Paper
      component="li"
      withBorder
      p="md"
      radius="lg"
      style={{ listStyle: 'none', opacity: isRead ? 0.6 : 1 }}
    >
      <Group justify="space-between">
        <Group gap="sm" wrap="nowrap">
          <ThemeIcon variant="light" color={isRead ? 'gray' : POSITIVE_COLOR} size="md" radius="md">
            <IconBell size={16} />
          </ThemeIcon>
          <Stack gap={2}>
            <Text fw={500}>{notification.title}</Text>
            <Text size="sm" c="dimmed">
              {notification.body}
            </Text>
          </Stack>
        </Group>
        <Group gap="xs">
          <Button
            size="sm"
            variant="subtle"
            onClick={() => setRead.mutate({ id: notification.id, read: !isRead })}
            loading={setRead.isPending}
          >
            {isRead ? 'Mark unread' : 'Mark read'}
          </Button>
          <Button
            size="sm"
            variant="subtle"
            color="red"
            onClick={() => dismiss.mutate(notification.id)}
            loading={dismiss.isPending}
          >
            Dismiss
          </Button>
        </Group>
      </Group>
    </Paper>
  )
}

export function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [page, setPage] = useState(1)
  const {
    data: notifications,
    isLoading,
    isLoadingError,
    refetch,
  } = useNotifications(unreadOnly, page)

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={1}>Notifications</Title>
        <Checkbox
          label="Unread only"
          checked={unreadOnly}
          onChange={(e) => {
            setUnreadOnly(e.currentTarget.checked)
            setPage(1)
          }}
        />
      </Group>
      {isLoadingError ? (
        <LoadError what="notifications" onRetry={refetch} />
      ) : isLoading || !notifications ? (
        <Text>Loading notifications…</Text>
      ) : notifications.data.length === 0 ? (
        <Text c="dimmed">No notifications.</Text>
      ) : (
        <Stack gap="sm" component="ul" style={{ padding: 0 }}>
          {notifications.data.map((notification) => (
            <NotificationRow key={notification.id} notification={notification} />
          ))}
        </Stack>
      )}
      {notifications && <PageControls pagination={notifications.pagination} onChange={setPage} />}
    </Stack>
  )
}
