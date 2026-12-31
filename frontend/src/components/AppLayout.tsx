import {
  ActionIcon,
  AppShell,
  Burger,
  Divider,
  Group,
  Indicator,
  Menu,
  NavLink,
  Stack,
  Text,
  Title,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import {
  IconArrowsLeftRight,
  IconBell,
  IconBuildingBank,
  IconBuildingStore,
  IconCalendarRepeat,
  IconChartPie,
  IconChevronDown,
  IconClipboardList,
  IconDevices,
  IconKey,
  IconLayoutDashboard,
  IconLogout,
  IconMoon,
  IconPigMoney,
  IconReportAnalytics,
  IconSun,
  IconTags,
  IconTarget,
  IconUsers,
  IconWallet,
  IconWand,
} from '@tabler/icons-react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useLogout, useMe } from '../features/auth/api'
import { useNotifications } from '../features/notifications/api'

const navItems = [
  { to: '/', label: 'Dashboard', icon: IconLayoutDashboard },
  { to: '/reports', label: 'Reports', icon: IconReportAnalytics },
  { to: '/banks', label: 'Banks', icon: IconBuildingBank },
  { to: '/accounts', label: 'Accounts', icon: IconWallet },
  { to: '/transactions', label: 'Transactions', icon: IconArrowsLeftRight },
  { to: '/categories', label: 'Categories', icon: IconTags },
  { to: '/category-rules', label: 'Category rules', icon: IconWand },
  { to: '/merchants', label: 'Merchants', icon: IconBuildingStore },
  { to: '/budgets', label: 'Budgets', icon: IconChartPie },
  { to: '/goals', label: 'Goals', icon: IconTarget },
  { to: '/recurring-transactions', label: 'Recurring', icon: IconCalendarRepeat },
  { to: '/assets', label: 'Assets', icon: IconPigMoney },
]

const adminNavItems = [
  { to: '/admin/users', label: 'Users', icon: IconUsers },
  { to: '/admin/audit-log', label: 'Audit log', icon: IconClipboardList },
]

export function AppLayout() {
  const [opened, { toggle, close }] = useDisclosure()
  const { setColorScheme } = useMantineColorScheme()
  const computedColorScheme = useComputedColorScheme('light')
  const location = useLocation()
  const navigate = useNavigate()
  const { data: user } = useMe()
  const logout = useLogout()
  const { data: unread = [] } = useNotifications(true)
  const hasUnread = unread.length > 0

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
            <Menu position="bottom-end">
              <Menu.Target>
                <ActionIcon variant="subtle" aria-label="Account menu">
                  <IconChevronDown size={18} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                {user && <Menu.Label>{user.name}</Menu.Label>}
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
      {/* The list is taller than a phone screen, so it scrolls. */}
      <AppShell.Navbar p="md" style={{ overflowY: 'auto' }}>
        <Stack gap={4}>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              component={Link}
              to={item.to}
              label={item.label}
              leftSection={<item.icon size={18} />}
              active={location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)}
              onClick={close}
            />
          ))}
          {user?.role === 'admin' && (
            <>
              <Divider my="xs" />
              <Text size="xs" c="dimmed" fw={700} px="sm">
                Admin
              </Text>
              {adminNavItems.map((item) => (
                <NavLink
                  key={item.to}
                  component={Link}
                  to={item.to}
                  label={item.label}
                  leftSection={<item.icon size={18} />}
                  active={
                    location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)
                  }
                  onClick={close}
                />
              ))}
            </>
          )}
        </Stack>
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  )
}
