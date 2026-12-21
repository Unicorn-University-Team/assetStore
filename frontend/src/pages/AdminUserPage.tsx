import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { describeFailure } from '../api/client'
import { listReports, reasonLabel, type Report, type ReportPage } from '../api/reports'
import { canDeleteAccount, deleteUser, getUser, MAX_CONFIRMED_VIOLATIONS, type UserAccount } from '../api/users'
import ConfirmDialog from '../components/ConfirmDialog'
import DataTable, { type Column } from '../components/DataTable'
import InlineError from '../components/InlineError'
import Pagination from '../components/Pagination'
import StatusMessage from '../components/StatusMessage'
import { usePageTitle } from '../usePageTitle'

function formatDay(iso: string): string {
  const date = new Date(iso)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function StatusBadge({ status }: { status: UserAccount['status'] }) {
  const suspended = status === 'SUSPENDED'
  return <span className={`account-status ${suspended ? 'status-suspended' : 'status-active'}`}>{suspended ? 'suspended' : 'active'}</span>
}

const HISTORY: Column<Report>[] = [
  { header: 'Date', cell: (report) => formatDay(report.createdAt), className: 'nowrap' },
  { header: 'Asset', cell: (report) => report.assetName ?? <em>Deleted asset</em> },
  { header: 'Reason', cell: (report) => reasonLabel(report.reason) },
]

// US-8: one account, its confirmed violations, and permanent deletion after a confirmation.
export default function AdminUserPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState<{ id: string; user: UserAccount | null; error: string; status: number } | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [page, setPage] = useState(1)
  const [pageOf, setPageOf] = useState(id)
  const [history, setHistory] = useState<{ id: string; page: number; result: ReportPage | null; error: string } | null>(null)
  const [historyRetry, setHistoryRetry] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')

  if (pageOf !== id) {
    setPageOf(id)
    setPage(1)
  }
  const requestPage = pageOf === id ? page : 1

  useEffect(() => {
    const controller = new AbortController()
    getUser(id, controller.signal)
      .then((user) => setLoaded({ id, user, error: '', status: 0 }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        const failure = describeFailure(cause, 'Could not load this account.')
        setLoaded({ id, user: null, error: failure.message, status: failure.status })
      })
    return () => controller.abort()
  }, [id, retryKey])

  useEffect(() => {
    const controller = new AbortController()
    const requestId = id
    listReports('resolved', requestPage, controller.signal, requestId)
      .then((result) => setHistory({ id: requestId, page: requestPage, result, error: '' }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setHistory({ id: requestId, page: requestPage, result: null, error: describeFailure(cause, 'Could not load the violation history.').message })
      })
    return () => controller.abort()
  }, [id, requestPage, historyRetry])

  const current = loaded?.id === id ? loaded : null
  const user = current?.user ?? null
  const missing = current?.status === 404
  const historyCurrent = history?.id === id && history.page === requestPage ? history : null
  usePageTitle(user?.username ?? (missing ? 'Account not found' : current?.error ? 'Could not load account' : 'User'))

  const cancelDelete = useCallback(() => {
    if (busy) return
    setConfirming(false)
    setActionError('')
  }, [busy])

  async function remove() {
    if (busy || !user) return
    setBusy(true)
    setActionError('')
    try {
      await deleteUser(user.id)
      navigate('/admin/users', { state: { notice: `${user.username} was deleted.` } })
    } catch (cause: unknown) {
      const failure = describeFailure(cause, 'The account could not be deleted.')
      // 404 is the only "gone" answer. 409 (not suspended) and 502/503 (content delete failed) leave the
      // account in place, so the dialog stays open and the admin can read the error and try again.
      if (failure.status === 404) {
        setConfirming(false)
        setLoaded({ id, user: null, error: failure.message || 'This account does not exist.', status: 404 })
        return
      }
      setActionError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  const breadcrumbs = (
    <div className="breadcrumbs">
      <Link to="/admin/users">Suspended users</Link>
      <span>/</span>
      <span>{user?.username ?? 'User'}</span>
    </div>
  )

  if (current?.error) {
    return (
      <main className="content-width page-state">
        {breadcrumbs}
        {missing ? (
          <StatusMessage kind="missing" heading="h1" title="Account not found" message="This account does not exist, or it has already been deleted.">
            <Link className="button button-primary" to="/admin/users">Back to suspended users</Link>
          </StatusMessage>
        ) : (
          <StatusMessage kind="error" heading="h1" title="Could not load this account" message={current.error}>
            <button type="button" className="button button-primary" onClick={() => { setLoaded(null); setRetryKey((value) => value + 1) }}>Try again</button>
            <Link className="button button-secondary" to="/admin/users">Back to suspended users</Link>
          </StatusMessage>
        )}
      </main>
    )
  }
  if (!user) return <main className="content-width page-state"><StatusMessage kind="loading" title="Loading account" /></main>

  const canDelete = canDeleteAccount(user)
  const deleteBlocked =
    user.role === 'ADMIN' ? 'An admin account cannot be deleted.'
    : user.status !== 'SUSPENDED' ? 'Only a suspended account can be deleted.'
    : !canDelete ? `Only an account with at least ${MAX_CONFIRMED_VIOLATIONS} confirmed violations can be deleted.`
    : ''
  const reports = historyCurrent?.result?.items ?? []

  return (
    <main className="content-width admin-page">
      {breadcrumbs}
      <div className="admin-heading user-heading">
        <h1>{user.username}</h1>
        {canDelete && (
          <button type="button" className="button button-danger" onClick={() => { setActionError(''); setConfirming(true) }} disabled={busy}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.5 4.5 H12.5 M6 4.5 V3.5 H10 V4.5 M5 4.5 L5.4 13 H10.6 L11 4.5" />
            </svg>
            Delete account
          </button>
        )}
      </div>
      <dl className="user-facts">
        <div><dt>Status</dt><dd><StatusBadge status={user.status} /></dd></div>
        <div><dt>Confirmed violations</dt><dd>{user.confirmedViolations}</dd></div>
      </dl>
      {deleteBlocked && <p className="history-note">{deleteBlocked}</p>}
      <h2 className="history-heading">Violation history</h2>
      {!historyCurrent && <p className="history-note">Loading violation history…</p>}
      {historyCurrent?.error && (
        <>
          <InlineError message={historyCurrent.error} />
          <button type="button" className="button button-secondary" onClick={() => setHistoryRetry((value) => value + 1)}>Try again</button>
        </>
      )}
      {historyCurrent?.result && historyCurrent.result.total === 0 && (
        <p className="history-note">No confirmed violations are recorded for this account.</p>
      )}
      {historyCurrent?.result && historyCurrent.result.total > 0 && reports.length === 0 && (
        <p className="history-note">This page of the history is empty.</p>
      )}
      {reports.length > 0 && (
        <DataTable className="plain" columns={HISTORY} rows={reports} getRowKey={(report) => report.id} />
      )}
      {historyCurrent?.result && (
        <Pagination
          page={requestPage}
          pageSize={historyCurrent.result.pageSize}
          total={historyCurrent.result.total}
          onChange={setPage}
          label="Violation history pages"
        />
      )}
      {confirming && (
        <ConfirmDialog
          title="Delete this account?"
          message={`“${user.username}” will be permanently deleted. This cannot be undone.`}
          confirmLabel={busy ? 'Deleting…' : 'Delete account'}
          cancelLabel="Cancel"
          danger
          busy={busy}
          error={actionError}
          onCancel={cancelDelete}
          onConfirm={() => { void remove() }}
        />
      )}
    </main>
  )
}
