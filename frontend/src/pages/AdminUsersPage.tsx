import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { describeFailure } from '../api/client'
import { listUsers, type UserAccount, type UserPage, type UserStatusFilter } from '../api/users'
import DataTable, { type Column } from '../components/DataTable'
import Pagination from '../components/Pagination'
import StatusFilter from '../components/StatusFilter'
import StatusMessage from '../components/StatusMessage'
import { usePageTitle } from '../usePageTitle'

const FILTERS: { value: UserStatusFilter; label: string }[] = [
  { value: 'suspended', label: 'Suspended' },
  { value: 'active', label: 'Active' },
]

function readFilter(value: string | null): UserStatusFilter {
  return value === 'active' ? 'active' : 'suspended'
}

function readNotice(state: unknown): string {
  return state && typeof state === 'object' && 'notice' in state && typeof state.notice === 'string' ? state.notice : ''
}

function StatusBadge({ status }: { status: UserAccount['status'] }) {
  const suspended = status === 'SUSPENDED'
  return <span className={`account-status ${suspended ? 'status-suspended' : 'status-active'}`}>{suspended ? 'suspended' : 'active'}</span>
}

const COLUMNS: Column<UserAccount>[] = [
  {
    header: 'Username',
    cell: (user) => (
      <Link to={`/admin/users/${user.id}`} onClick={(event) => event.stopPropagation()}>{user.username}</Link>
    ),
  },
  { header: 'Status', cell: (user) => <StatusBadge status={user.status} /> },
  { header: 'Confirmed violations', cell: (user) => user.confirmedViolations, className: 'nowrap' },
]

// US-8: suspended accounts by default, with a status filter. A row opens the profile and its violation history.
export default function AdminUsersPage() {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const status = readFilter(params.get('status'))
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1)
  const request = `${status}:${page}`
  const [loaded, setLoaded] = useState<{ request: string; result: UserPage | null; error: string } | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [notice, setNotice] = useState(() => readNotice(location.state))
  const handedNotice = readNotice(location.state)
  usePageTitle(status === 'suspended' ? 'Suspended users' : 'Active users')

  useEffect(() => {
    if (handedNotice) navigate(location.pathname + location.search, { replace: true, state: null })
  }, [handedNotice, navigate, location.pathname, location.search])

  useEffect(() => {
    const controller = new AbortController()
    listUsers(status, page, controller.signal)
      .then((result) => setLoaded({ request, result, error: '' }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        const failure = describeFailure(cause, 'Could not load the users.')
        setLoaded((previous) => previous?.request === request && previous.result ? previous : { request, result: null, error: failure.message })
      })
    return () => controller.abort()
  }, [status, page, request, retryKey])

  const loading = loaded?.request !== request
  const result = loading ? null : loaded.result
  const error = loading ? '' : loaded.error
  const users = result?.items ?? []

  function retry() {
    setLoaded(null)
    setRetryKey((value) => value + 1)
  }

  function changeFilter(next: UserStatusFilter) {
    setParams(next === 'suspended' ? {} : { status: next })
  }

  function changePage(nextPage: number) {
    const next = new URLSearchParams(params)
    if (nextPage <= 1) next.delete('page')
    else next.set('page', String(nextPage))
    setParams(next)
    window.scrollTo({ top: 0 })
  }

  const title = status === 'suspended' ? 'Suspended users' : 'Active users'
  return (
    <main className="content-width admin-page">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>{title}</h1>
        </div>
        {result && <p className="admin-count">{result.total} {result.total === 1 ? 'user' : 'users'}</p>}
      </div>
      {notice && (
        <p className="admin-notice" role="status">
          {notice}
          <button type="button" className="text-link" onClick={() => setNotice('')}>Dismiss</button>
        </p>
      )}
      <StatusFilter label="Filter by status" options={FILTERS} value={status} onChange={changeFilter} />
      {loading && <StatusMessage kind="loading" title="Loading users" />}
      {!loading && error && (
        <StatusMessage kind="error" title="Could not load the users" message={error}>
          <button type="button" className="button button-primary" onClick={retry}>Try again</button>
        </StatusMessage>
      )}
      {!loading && !error && !users.length && (
        <StatusMessage
          kind="empty"
          title={result && result.total > 0 ? 'This page is empty' : status === 'suspended' ? 'No suspended users' : 'No active users'}
          message={result && result.total > 0
            ? 'There are fewer users than this page needs.'
            : status === 'suspended'
              ? 'Accounts appear here after five confirmed violations.'
              : 'No account has this status.'}
        >
          {result && result.total > 0 && <button type="button" className="button button-secondary" onClick={() => changePage(1)}>Back to the first page</button>}
        </StatusMessage>
      )}
      {!loading && !error && users.length > 0 && (
        <DataTable
          columns={COLUMNS}
          rows={users}
          getRowKey={(user) => user.id}
          onRowClick={(user) => navigate(`/admin/users/${user.id}`)}
        />
      )}
      {!loading && !error && result && (
        <Pagination page={page} pageSize={result.pageSize} total={result.total} onChange={changePage} label="User pages" />
      )}
    </main>
  )
}
