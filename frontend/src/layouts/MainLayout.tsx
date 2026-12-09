import { useEffect, useId, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/auth-context'
import { listReports } from '../api/reports'
import LiveCount from '../components/LiveCount'
import PageErrorBoundary from '../components/PageErrorBoundary'
import SearchBar from '../components/SearchBar'
import { useLiveTick } from '../useLiveTick'

// Number of open reports next to the admin's "Reports" link. Read again every minute, when the admin comes back to
// the tab and after each page change (a decision on a report lowers it). Nothing is shown when it cannot be read.
function OpenReportCount() {
  const tick = useLiveTick(60_000)
  const { pathname } = useLocation()
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listReports('open', 1, controller.signal)
      .then((page) => setOpen(page.total))
      .catch(() => undefined)
    return () => controller.abort()
  }, [tick, pathname])

  if (!open) return null
  return <span className="header-badge" aria-label={`${open} open`}><LiveCount value={open} /></span>
}

function initial(username: string): string {
  const first = Array.from(username.trim())[0]
  return first ? first.toLocaleUpperCase() : '?'
}

function navClass({ isActive }: { isActive: boolean }) {
  return isActive ? 'active' : undefined
}

function HeaderWorkspaceMenu() {
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const menuId = useId()
  const menuRef = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const open = menuPath === pathname
  const inWorkspace = pathname === '/my' || pathname.startsWith('/my/')

  useEffect(() => {
    if (!open) return
    function onPointer(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuPath(null)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuPath(null)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="header-workspace" ref={menuRef}>
      <button
        type="button"
        className={`header-workspace-button${inWorkspace ? ' is-current' : ''}`}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setMenuPath(open ? null : pathname)}
      >
        <span className="header-workspace-long">My workspace</span>
        <span className="header-workspace-short">Workspace</span>
        <svg viewBox="0 0 12 8" width="12" height="8" aria-hidden="true"><path d="M1 1.5 L6 6.5 L11 1.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="workspace-menu-panel" id={menuId}>
          <NavLink to="/my/assets" end className={navClass} onClick={() => setMenuPath(null)}>My assets</NavLink>
          <NavLink to="/my/assets/new" className={navClass} onClick={() => setMenuPath(null)}>New asset</NavLink>
          <NavLink to="/my/collections" className={navClass} onClick={() => setMenuPath(null)}>My collections</NavLink>
        </div>
      )}
    </div>
  )
}

// One header for every page, so the account controls never move: the search (or a spacer) in the middle, then
// the admin links, My workspace next to the user, and Log out on the right (Publish and Log in for guests).
function SiteHeader() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { user, status, logout } = useAuth()
  const [busy, setBusy] = useState(false)
  const isAdmin = user?.role === 'ADMIN'
  const inAdmin = isAdmin && (pathname === '/admin' || pathname.startsWith('/admin/'))
  const inWorkspace = pathname === '/my' || pathname.startsWith('/my/')
  // The catalogue has its own search field; the workspace and admin pages search nothing in the catalogue.
  const showSearch = pathname !== '/' && !inWorkspace && !inAdmin

  function searchAssets(value: string) {
    // Clearing the field (×) on another page only empties it, it does not leave the page.
    if (value) navigate(`/?search=${encodeURIComponent(value)}`)
  }

  async function onLogout() {
    setBusy(true)
    try {
      await logout()
    } finally {
      setBusy(false)
    }
  }

  return (
    <header className="site-header">
      <div className="header-inner">
        <Link className="brand" to="/" aria-label="assetStore home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>assetStore</span>
        </Link>
        {inAdmin && <span className="admin-badge">Admin</span>}
        {showSearch ? <SearchBar value="" onSearch={searchAssets} /> : <span className="header-spacer" />}
        {status === 'loading' ? <span className="header-account" /> : user ? (
          <>
            <div className="header-account">
              {isAdmin && (
                <nav className="header-admin-nav" aria-label="Admin sections">
                  <NavLink className={navClass} to="/admin/reports">Reports<OpenReportCount /></NavLink>
                  <NavLink className={navClass} to="/admin/users" aria-label="Suspended users">
                    <span className="header-admin-long">Suspended users</span>
                    <span className="header-admin-short" aria-hidden="true">Users</span>
                  </NavLink>
                  <NavLink className={navClass} to="/admin/audit-log">Audit log</NavLink>
                </nav>
              )}
              <HeaderWorkspaceMenu />
              <span className="header-user">
                <span className="header-avatar" aria-hidden="true">{initial(user.username)}</span>
                <span className="header-user-name">{user.username}</span>
              </span>
              <button className="header-login" type="button" onClick={() => { void onLogout() }} disabled={busy}>Log out</button>
            </div>
          </>
        ) : (
          <>
            {/* On a phone only "Publish": with the login link it still fits on the first row. */}
            <Link className="header-publish" to="/my/assets/new">Publish<span className="header-publish-more"> an asset</span></Link>
            <Link className="header-login" to="/login">Log in</Link>
          </>
        )}
      </div>
    </header>
  )
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <Link className="brand footer-brand" to="/"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>assetStore</span></Link>
      <span>Free assets for the games we make together.</span>
      <Link className="text-link" to="/">Browse catalogue ↗</Link>
    </footer>
  )
}

export default function MainLayout() {
  const { pathname } = useLocation()
  const isAuthPage = pathname === '/login' || pathname === '/register'

  return (
    <div className="app-shell">
      {!isAuthPage && <SiteHeader />}
      <PageErrorBoundary key={pathname}>
        <Outlet />
      </PageErrorBoundary>
      {!isAuthPage && <SiteFooter />}
    </div>
  )
}
