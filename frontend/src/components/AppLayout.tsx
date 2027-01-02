import {
  ActionIcon,
  AppShell,
  Burger,
  Group,
  Indicator,
  Menu,
  Title,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import {
  IconBell,
  IconChevronDown,
  IconDevices,
  IconKey,
  IconLogout,
  IconMoon,
  IconSun,
  IconUser,
} from '@tabler/icons-react'
import { Link, Outlet, useNavigate } from 'react-router-dom'
import { useLogout, useMe } from '../features/auth/api'
import { useNotifications } from '../features/notifications/api'
import { MainNav } from './MainNav'

export function AppLayout() {
  const [opened, { toggle, close }] = useDisclosure()
  const { setColorScheme } = useMantineColorScheme()
  const computedColorScheme = useComputedColorScheme('light')
  const navigate = useNavigate()
  const { data: user } = useMe()
  const logout = useLogout()
  const { data: unread } = useNotifications(true)
  const hasUnread = unread !== undefined && unread.data.length > 0

  return (
    <AppShell
      header={{ height: 60 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group>
            <Burger
              opened={opened}
              onClick={toggle}
              hiddenFrom="sm"
              size="sm"
              aria-label="Navigation menu"
              aria-expanded={opened}
            />
            <Title order={3}>Keel</Title>
          </Group>
          <Group gap="xs">
            {/* The dot is only visible, so the label says the same to screen readers. */}
            <Indicator disabled={!hasUnread} offset={5} size={8}>
              <ActionIcon
                component={Link}
                to="/notifications"
                variant="subtle"
                aria-label={hasUnread ? 'Notifications (unread)' : 'Notifications'}
                onClick={close}
              >
                <IconBell size={18} />
              </ActionIcon>
            </Indicator>
            <ActionIcon
              variant="subtle"
              aria-label="Toggle color scheme"
              onClick={() => setColorScheme(computedColorScheme === 'dark' ? 'light' : 'dark')}
            >
              {computedColorScheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
            </ActionIcon>
            {/* A fixed width, because a long name could otherwise make the menu wider than a
                phone. That widens the page, which moves the menu, and it never settles. */}
            <Menu position="bottom-end" width={220}>
              <Menu.Target>
                <ActionIcon variant="subtle" aria-label="Account menu">
                  <IconChevronDown size={18} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                {user && <Menu.Label style={{ overflowWrap: 'anywhere' }}>{user.name}</Menu.Label>}
                <Menu.Item
                  component={Link}
                  to="/settings/profile"
                  leftSection={<IconUser size={16} />}
                  onClick={close}
                >
                  Profile
                </Menu.Item>
                <Menu.Item
                  component={Link}
                  to="/settings/sessions"
                  leftSection={<IconDevices size={16} />}
                  onClick={close}
                >
                  Sessions
                </Menu.Item>
                <Menu.Item
                  component={Link}
                  to="/settings/password"
                  leftSection={<IconKey size={16} />}
                  onClick={close}
                >
                  Change password
                </Menu.Item>
                <Menu.Divider />
                <Menu.Item
                  leftSection={<IconLogout size={16} />}
                  onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/login') })}
                >
                  Log out
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>
      {/* With a group open, the list can be taller than the screen, so it scrolls. */}
      <AppShell.Navbar p="md" style={{ overflowY: 'auto' }}>
        <MainNav isAdmin={user?.role === 'admin'} onNavigate={close} />
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  )
}
