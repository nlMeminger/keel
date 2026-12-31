import { NavLink, Stack, useMatches } from '@mantine/core'
import {
  IconArrowsLeftRight,
  IconChecklist,
  IconLayoutDashboard,
  IconReportAnalytics,
  IconShieldLock,
  IconWallet,
  type TablerIcon,
} from '@tabler/icons-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'

interface NavPage {
  to: string
  label: string
}

interface NavGroup {
  label: string
  icon: TablerIcon
  pages: NavPage[]
  adminOnly?: boolean
}

/** A top-level entry is either a page of its own or a group that expands to show its pages. */
type NavEntry = (NavPage & { icon: TablerIcon }) | NavGroup

const navEntries: NavEntry[] = [
  { to: '/', label: 'Dashboard', icon: IconLayoutDashboard },
  {
    label: 'Accounts',
    icon: IconWallet,
    pages: [
      { to: '/accounts', label: 'Accounts' },
      { to: '/banks', label: 'Banks' },
      { to: '/assets', label: 'Assets' },
    ],
  },
  {
    label: 'Transactions',
    icon: IconArrowsLeftRight,
    pages: [
      { to: '/transactions', label: 'All transactions' },
      { to: '/recurring-transactions', label: 'Recurring' },
      { to: '/categories', label: 'Categories' },
      { to: '/category-rules', label: 'Category rules' },
      { to: '/merchants', label: 'Merchants' },
    ],
  },
  {
    label: 'Planning',
    icon: IconChecklist,
    pages: [
      { to: '/budgets', label: 'Budgets' },
      { to: '/goals', label: 'Goals' },
    ],
  },
  { to: '/reports', label: 'Reports', icon: IconReportAnalytics },
  {
    label: 'Admin',
    icon: IconShieldLock,
    adminOnly: true,
    pages: [
      { to: '/admin/users', label: 'Users' },
      { to: '/admin/audit-log', label: 'Audit log' },
    ],
  },
]

/** Whether a URL is this page or one nested under it, such as /banks/123 under /banks. */
function isCurrent(page: NavPage, pathname: string) {
  return pathname === page.to || pathname.startsWith(`${page.to}/`)
}

/** The label of the group holding the page at this URL, if it is in one. */
function findGroup(pathname: string) {
  return navEntries.find(
    (entry) => 'pages' in entry && entry.pages.some((page) => isCurrent(page, pathname)),
  )?.label
}

interface MainNavProps {
  isAdmin: boolean
  /** Called when a page is chosen, so the phone menu can close. */
  onNavigate: () => void
}

/** The main menu: top-level pages, and groups that expand in place to show theirs. */
export function MainNav({ isAdmin, onNavigate }: MainNavProps) {
  const { pathname } = useLocation()
  // The menu is behind the burger button below this breakpoint, where space is short.
  const isPhone = useMatches({ base: true, sm: false })
  const currentGroup = findGroup(pathname)
  const [openGroups, setOpenGroups] = useState(currentGroup ? [currentGroup] : [])
  const [lastGroup, setLastGroup] = useState(currentGroup)

  /** Opens a group. On a phone the others close, to keep the list short. */
  function openGroup(label: string) {
    setOpenGroups((open) => (isPhone ? [label] : [...open, label]))
  }

  // Moving to a page in another group, by any link, opens that group. This only runs on the
  // move itself, so the user can still collapse the group they are in.
  if (currentGroup !== lastGroup) {
    setLastGroup(currentGroup)
    if (currentGroup && !openGroups.includes(currentGroup)) openGroup(currentGroup)
  }

  function renderPage(page: NavPage, icon?: React.ReactNode) {
    const current = isCurrent(page, pathname)
    return (
      <NavLink
        key={page.to}
        component={Link}
        to={page.to}
        label={page.label}
        leftSection={icon}
        active={current}
        aria-current={current ? 'page' : undefined}
        onClick={onNavigate}
      />
    )
  }

  return (
    <Stack gap={4}>
      {navEntries.map((entry) => {
        const icon = <entry.icon size={18} />
        if (!('pages' in entry)) return renderPage(entry, icon)
        if (entry.adminOnly && !isAdmin) return null

        const { label } = entry
        const opened = openGroups.includes(label)
        return (
          // Mantine draws this as an <a>, which needs an href to take keyboard focus and the
          // button role because it goes nowhere: clicking it only expands the group.
          <NavLink
            key={label}
            href="#"
            role="button"
            aria-expanded={opened}
            label={label}
            leftSection={icon}
            // Lines the pages up with the group's label rather than its icon.
            childrenOffset={28}
            // While open, the current page inside is highlighted instead.
            active={!opened && label === currentGroup}
            opened={opened}
            onChange={(open) =>
              open
                ? openGroup(label)
                : setOpenGroups((groups) => groups.filter((group) => group !== label))
            }
          >
            {entry.pages.map((page) => renderPage(page))}
          </NavLink>
        )
      })}
    </Stack>
  )
}
