import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { describeFailure } from '../api/client'
import { listReports, reasonLabel, type Report } from '../api/reports'
import { deleteUser, getUser, type UserAccount } from '../api/users'
import ConfirmDialog from '../components/ConfirmDialog'
import DataTable, { type Column } from '../components/DataTable'
import InlineError from '../components/InlineError'
import StatusMessage from '../components/StatusMessage'
import { formatDateTime } from '../formatDate'
import { usePageTitle } from '../usePageTitle'

type Loaded = { id: string; user: UserAccount | null; violations: Report[]; error: string }

// Violation history: the accepted reports on the user's assets.
const COLUMNS: Column<Report>[] = [
  { header: 'Date', cell: (report) => formatDateTime(report.decidedAt ?? report.createdAt), className: 'nowrap' },
  { header: 'Asset', cell: (report) => report.assetName ?? <em>Deleted asset</em> },
  { header: 'Reason', cell: (report) => reasonLabel(report.reason) },
]

// US-8: a user with the violation history and the permanent deletion of a suspended account.
export default function AdminUserDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const cancelConfirm = useCallback(() => setConfirming(false), [])
  usePageTitle('User')

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([getUser(id, controller.signal), listReports('resolved', 1, controller.signal, id)])
      .then(([user, violations]) => setLoaded({ id, user, violations: violations.items, error: '' }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setLoaded({ id, user: null, violations: [], error: describeFailure(cause, 'Could not load the user.').message })
      })
    return () => controller.abort()
  }, [id, retryKey])

  const loading = loaded?.id !== id
  const user = loading ? null : loaded.user
  const error = loading ? '' : loaded.error
  const violations = loading ? [] : loaded.violations

  function reload() {
    setLoaded(null)
    setRetryKey((value) => value + 1)
  }

  async function remove() {
    if (busy || !user) return
    setBusy(true)
    setActionError('')
    try {
      await deleteUser(user.id)
      navigate('/admin/users', { replace: true, state: { notice: 'The account has been deleted.' } })
    } catch (cause) {
      setConfirming(false)
      setActionError(describeFailure(cause, 'The account could not be deleted.').message)
      // Deleted or reactivated in the meantime: show the current state.
      setRetryKey((value) => value + 1)
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return <main className="content-width admin-page"><StatusMessage kind="loading" title="Loading user" /></main>
  }
  if (error || !user) {
    return (
      <main className="content-width admin-page">
        <StatusMessage kind="error" title="Could not load the user" message={error}>
          <button type="button" className="button button-primary" onClick={reload}>Try again</button>
        </StatusMessage>
      </main>
    )
  }

  const canDelete = user.status === 'SUSPENDED' && user.role === 'USER'

  return (
    <main className="content-width admin-page">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>{user.username}</h1>
        </div>
        {canDelete && (
          <button type="button" className="button button-primary" onClick={() => setConfirming(true)} disabled={busy}>Delete account</button>
        )}
      </div>
      {actionError && <InlineError message={actionError} />}
      <dl className="report-facts">
        <div><dt>Status</dt><dd>{user.status === 'SUSPENDED' ? 'Suspended' : 'Active'}</dd></div>
        <div><dt>Confirmed violations</dt><dd>{user.confirmedViolations}</dd></div>
      </dl>
      {!canDelete && <p>Only a suspended account of a regular user can be deleted.</p>}
      <h2>Violation history</h2>
      {violations.length === 0
        ? <p>No confirmed violations.</p>
        : <DataTable columns={COLUMNS} rows={violations} getRowKey={(report) => report.id} />}
      {confirming && (
        <ConfirmDialog
          title={`Delete account “${user.username}”?`}
          message="The account and the content that must be removed with it will be permanently deleted."
          confirmLabel={busy ? 'Deleting…' : 'Confirm'}
          busy={busy}
          onCancel={cancelConfirm}
          onConfirm={() => { void remove() }}
        />
      )}
    </main>
  )
}
