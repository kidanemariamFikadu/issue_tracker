import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useAuth } from '../auth/AuthContext';
import { NotificationBell } from './NotificationBell';
import { Avatar } from '../components/Avatar';
import { Alert } from '../components/ui';
import { focusRing } from '../components/design';
import type { Permission } from '../lib/types';
import { REPORT_SECTIONS, SETTINGS_SECTIONS, type SectionDef } from '../lib/sections';
import {
  DEFAULT_PRODUCT_NAME,
  logoUrl,
  useApplyBrandTheme,
  useBranding,
  type Branding,
} from '../lib/branding';

type NavItem = {
  to: string;
  label: string;
  icon: ReactNode;
  permission?: Permission;
  end?: boolean;
  /**
   * A page with sections (tabs) becomes an expandable group: `to` is its base
   * path and each child is one section's route. Adding a tabbed page is one
   * more entry here plus a list in lib/sections.ts.
   */
  children?: SectionDef[];
};

/** One shared stroke style, so the icons read as a set. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const NAV: NavItem[] = [
  {
    to: '/',
    label: 'Dashboard',
    end: true,
    icon: (
      <Icon>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </Icon>
    ),
  },
  {
    to: '/issues',
    label: 'Issues',
    icon: (
      <Icon>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </Icon>
    ),
  },
  {
    to: '/incidents',
    label: 'Incidents',
    icon: (
      <Icon>
        <path d="M12 3.5 21 19.5H3L12 3.5z" />
        <path d="M12 10v4M12 17h.01" />
      </Icon>
    ),
  },
  {
    to: '/reports',
    label: 'Reports',
    permission: 'report.view',
    children: REPORT_SECTIONS,
    icon: (
      <Icon>
        <path d="M4 20V11M10 20V4M16 20v-7M2 20h20" />
      </Icon>
    ),
  },
  {
    to: '/settings',
    label: 'Settings',
    permission: 'settings.manage',
    children: SETTINGS_SECTIONS,
    icon: (
      <Icon>
        <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="8" cy="17" r="2" />
      </Icon>
    ),
  },
  {
    to: '/manuals',
    label: 'Manuals',
    permission: 'manual.read',
    icon: (
      <Icon>
        <path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4z" />
        <path d="M5 17a3 3 0 0 1 3-3h10" />
      </Icon>
    ),
  },
];

const ROLE_LABELS = { admin: 'Administrator', dev: 'Developer', user: 'Reporter' } as const;

/**
 * The 32px mark: the uploaded logo when there is one, else the "IT" square.
 * The logo needs the session cookie, which a same-origin <img> sends; if it
 * fails to load the "IT" square stays.
 */
export function BrandMark({
  branding,
  className,
}: {
  branding?: Branding;
  className?: string;
}) {
  const [failedVersion, setFailedVersion] = useState<number | null>(null);
  const showLogo = Boolean(branding?.hasLogo) && failedVersion !== branding?.version;
  return (
    <span
      className={clsx(
        'grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-[10px] text-xs font-bold',
        showLogo ? 'border border-[#E3E8EB] bg-white' : 'bg-primary text-primary-fg',
        className,
      )}
    >
      {showLogo ? (
        <img
          src={logoUrl(branding!.version)}
          alt=""
          className="h-full w-full object-contain"
          onError={() => setFailedVersion(branding!.version)}
        />
      ) : (
        'IT'
      )}
    </span>
  );
}

/** The product mark and name. Used by the sidebar and the mobile bar. */
function Brand() {
  const { data } = useBranding();
  return (
    <Link
      to="/"
      className={clsx('flex min-w-0 items-center gap-2.5 font-bold tracking-tight', focusRing)}
    >
      <BrandMark branding={data} />
      <span className="min-w-0 truncate">{data?.productName ?? DEFAULT_PRODUCT_NAME}</span>
    </Link>
  );
}

/**
 * An expandable sidebar group. Open automatically while the path is inside the
 * group; otherwise the button toggles it. The same component serves the
 * desktop sidebar and the mobile drawer.
 */
function NavGroup({ item, sections }: { item: NavItem; sections: SectionDef[] }) {
  const { pathname } = useLocation();
  const inside = pathname === item.to || pathname.startsWith(`${item.to}/`);
  const [manual, setManual] = useState(false);
  const listId = useId();
  const open = inside || manual;

  // Leaving the group collapses it again, so it re-opens only on a click.
  useEffect(() => {
    if (!inside) setManual(false);
  }, [inside]);

  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        // Inside the group the section is always shown; the button then just points at it.
        onClick={() => setManual((value) => !value)}
        className={clsx(
          'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition',
          focusRing,
          inside ? 'text-[#171717]' : 'text-slate-500 hover:bg-slate-100 hover:text-[#171717]',
        )}
      >
        {item.icon}
        <span className="flex-1">{item.label}</span>
        <svg
          viewBox="0 0 24 24"
          className={clsx('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <ul
        id={listId}
        hidden={!open}
        className="mt-1 space-y-0.5 border-l border-[#E3E8EB] pl-3 ml-5"
      >
        {sections.map((child) => (
          <li key={child.key}>
            <NavLink
              to={`${item.to}/${child.key}`}
              className={({ isActive }) =>
                clsx(
                  'block rounded-lg px-3 py-2 text-sm font-medium transition',
                  focusRing,
                  isActive
                    ? 'bg-primary text-primary-fg'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-[#171717]',
                )
              }
            >
              {child.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The vertical navigation. One component serves the desktop sidebar and the
 * mobile drawer, so the two can never drift apart.
 */
function SideNav({ items }: { items: NavItem[] }) {
  return (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="px-2 pt-1">
        <Brand />
      </div>

      <nav aria-label="Main" className="flex flex-col gap-1">
        {items.map((item) =>
          item.children ? (
            <NavGroup key={item.to} item={item} sections={item.children} />
          ) : (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  focusRing,
                  isActive
                    ? 'bg-primary text-primary-fg'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-[#171717]',
                )
              }
            >
              {item.icon}
              {item.label}
            </NavLink>
          ),
        )}
      </nav>
    </div>
  );
}

/** Shown after a sign-in with a recovery code; passed through navigate state. */
function RecoveryNotice() {
  const location = useLocation();
  const left = (location.state as { recoveryCodesLeft?: number } | null)?.recoveryCodesLeft;
  const [dismissed, setDismissed] = useState(false);
  return (
    <div aria-live="polite" className={typeof left === 'number' && !dismissed ? 'mb-3' : undefined}>
      {typeof left === 'number' && !dismissed && (
        <Alert tone="warning">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>
              You signed in with a recovery code. {left} left. Generate new ones in your{' '}
              <Link to="/profile" className="font-medium underline">
                profile
              </Link>
              .
            </span>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="rounded-full px-3 py-1 text-xs font-medium hover:bg-amber-100"
            >
              Dismiss
            </button>
          </span>
        </Alert>
      )}
    </div>
  );
}

export function AppLayout() {
  const { session, can, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { data: branding } = useBranding();
  useApplyBrandTheme();

  const items = NAV.filter((item) => !item.permission || can(item.permission));
  const user = session!.user;

  // Following a link in the drawer should dismiss it.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // Escape closes the drawer, as it would any dialog.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const signOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div
      className="min-h-screen bg-[#F7F8F9] text-[#171717] lg:flex"
      style={{ fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* The sidebar, from the lg breakpoint up. */}
      <aside className="hidden w-64 shrink-0 border-r border-[#E3E8EB] bg-white lg:sticky lg:top-0 lg:block lg:h-screen print:hidden">
        <SideNav items={items} />
      </aside>

      {/* Below lg the same navigation becomes a slide-over drawer. */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden print:hidden">
          <div
            className="absolute inset-0 bg-[#171717]/40"
            onClick={() => setDrawerOpen(false)}
            aria-hidden
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-[#E3E8EB] bg-white shadow-xl"
          >
            <SideNav items={items} />
          </aside>
        </div>
      )}

      <div className="min-w-0 flex-1">
        {/*
          The utility strip. The sidebar owns navigation, so this holds only
          what belongs to the person rather than the product: the New issue
          action, notifications and the account menu. No border — the page title below it should be
          what the eye lands on, not a bar of chrome.
        */}
        <div className="sticky top-0 z-20 bg-[#F7F8F9]/90 backdrop-blur print:hidden">
          <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4">
            <div className="flex items-center gap-2 lg:hidden">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                className={clsx(
                  'grid h-10 w-10 place-items-center rounded-full border border-[#E3E8EB] bg-white text-slate-600 transition hover:text-[#171717]',
                  focusRing,
                )}
                aria-label="Open navigation"
                aria-expanded={drawerOpen}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden
                >
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              </button>
              <BrandMark branding={branding} />
            </div>

            <div className="ml-auto flex items-center gap-2">
              {/* Lives here, not in the sidebar, so it stays visible with the menu hidden. */}
              {can('issue.create') && (
                <Link
                  to="/issues/new"
                  className={clsx(
                    'inline-flex items-center justify-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-fg transition hover:bg-primary-hover',
                    focusRing,
                  )}
                >
                  New issue
                </Link>
              )}

              {/* FR-5.2 - unread count and a popup of recent notifications. */}
              <NotificationBell />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((open) => !open)}
                  className={clsx(
                    'flex items-center gap-2 rounded-full py-1 pl-1 pr-3 transition hover:bg-white',
                    focusRing,
                  )}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                >
                  <Avatar
                    name={user.name}
                    userId={user.id}
                    hasPhoto={Boolean(user.profilePhoto)}
                    size="sm"
                    key={user.profilePhoto ?? 'none'}
                  />
                  <span className="hidden text-left leading-tight sm:block">
                    <span className="block text-sm font-semibold">{user.name}</span>
                    <span className="block text-xs text-slate-500">{ROLE_LABELS[user.role]}</span>
                  </span>
                </button>

                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-10"
                      onClick={() => setMenuOpen(false)}
                      aria-hidden
                    />
                    <div
                      role="menu"
                      className="absolute right-0 z-20 mt-2 w-60 overflow-hidden rounded-[18px] border border-[#E3E8EB] bg-white py-1.5 shadow-lg"
                    >
                      <div className="border-b border-[#E3E8EB] px-4 py-2.5">
                        <p className="truncate text-sm font-semibold">{user.name}</p>
                        <p className="truncate text-xs text-slate-500">{user.email}</p>
                      </div>
                      <Link
                        to="/profile"
                        onClick={() => setMenuOpen(false)}
                        className="block px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50 hover:text-[#171717]"
                      >
                        My profile and security
                      </Link>
                      <Link
                        to="/issues?mine=true"
                        onClick={() => setMenuOpen(false)}
                        className="block px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50 hover:text-[#171717]"
                      >
                        My issues
                      </Link>
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="block w-full border-t border-[#E3E8EB] px-4 py-2 text-left text-sm text-slate-600 transition hover:bg-slate-50 hover:text-[#171717]"
                      >
                        Sign out
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        <main className="mx-auto max-w-7xl px-4 pb-10 pt-2">
          <RecoveryNotice />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
