import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AUDIT_ACTIONS, AUDIT_OBJECT_TYPES, isAuditId, listAuditLog, type AuditLogEntry, type AuditLogFilter,
} from '../api/auditLog'
import { describeFailure } from '../api/client'
import DataTable, { type Column } from '../components/DataTable'
import StatusMessage from '../components/StatusMessage'
import { formatDateTime } from '../formatDate'
import { usePageTitle } from '../usePageTitle'

function shortId(id: string): string {
  return id.slice(0, 8)
}

function show(value: unknown): string {
  return value === null || value === undefined || value === '' ? '—' : String(value)
}

// assetUpdated keeps the changed fields: { name: { old, new } }.
function Changes({ changes }: { changes: AuditLogEntry['changes'] }) {
  const fields = changes ? Object.entries(changes) : []
  if (!fields.length) return <span className="muted">—</span>
  return (
    <ul className="audit-changes">
      {fields.map(([field, change]) => (
        <li key={field}><b>{field}</b>: {show(change.old)} → {show(change.new)}</li>
      ))}
    </ul>
  )
}

const COLUMNS: Column<AuditLogEntry>[] = [
  { header: 'When', cell: (entry) => formatDateTime(entry.createdAt), className: 'nowrap' },
  { header: 'Action', cell: (entry) => <code>{entry.action}</code>, className: 'nowrap' },
  {
    header: 'Object',
    cell: (entry) => <>{entry.objectType} <span className="muted" title={entry.objectId}>{shortId(entry.objectId)}</span></>,
  },
  {
    header: 'Done by',
    cell: (entry) => entry.actorId
      ? <>{entry.actorName ?? <span className="muted">deleted account</span>} <span className="muted" title={entry.actorId}>{shortId(entry.actorId)}</span></>
      : <span className="muted">unknown</span>,
  },
  { header: 'Changes', cell: (entry) => <Changes changes={entry.changes} /> },
  { header: 'Service', cell: (entry) => entry.service, className: 'nowrap' },
]

// The audit log of all services, newest first (README, Audit log). Cursor paging: "Load more" appends older entries.
export default function AdminAuditLogPage() {
  const [params, setParams] = useSearchParams()
  const filter: AuditLogFilter = {
    action: params.get('action') ?? '',
    objectType: params.get('objectType') ?? '',
    objectId: (params.get('objectId') ?? '').trim(),
    actorId: (params.get('actorId') ?? '').trim(),
  }
  // The backend accepts only a uuid here; a half-typed id asks for nothing instead of a 400.
  const idsValid = isAuditId(filter.objectId) && isAuditId(filter.actorId)
  const key = `${filter.action}|${filter.objectType}|${filter.objectId}|${filter.actorId}`
  // The ID fields keep their own text: the URL updates a moment later, and a field that follows it would drop
  // characters typed in between.
  const [draft, setDraft] = useState({ objectId: params.get('objectId') ?? '', actorId: params.get('actorId') ?? '' })
  const [loaded, setLoaded] = useState<{ key: string; items: AuditLogEntry[]; nextCursor: string | null; error: string } | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  usePageTitle('Audit log')

  // A new filter starts from the newest entry again.
  useEffect(() => {
    setCursor(null)
  }, [key])

  useEffect(() => {
    if (!idsValid) {
      setLoaded({ key, items: [], nextCursor: null, error: '' })
      return
    }
    const controller = new AbortController()
    listAuditLog(filter, cursor, controller.signal)
      .then((page) => {
        setLoaded((previous) => ({
          key,
          items: cursor && previous?.key === key ? [...previous.items, ...page.items] : page.items,
          nextCursor: page.nextCursor,
          error: '',
        }))
        setLoadingMore(false)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        const failure = describeFailure(cause, 'Could not load the audit log.')
        setLoaded((previous) => ({ key, items: previous?.key === key ? previous.items : [], nextCursor: null, error: failure.message }))
        setLoadingMore(false)
      })
    return () => controller.abort()
    // filter is derived from key
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cursor, retryKey])

  const loading = loaded?.key !== key
  const items = loading ? [] : loaded.items
  const error = loading ? '' : loaded.error

  function change(name: keyof AuditLogFilter, value: string) {
    if (name === 'objectId' || name === 'actorId') setDraft((previous) => ({ ...previous, [name]: value }))
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (value.trim()) next.set(name, value.trim())
      else next.delete(name)
      return next
    }, { replace: true })
  }

  function retry() {
    setLoaded(null)
    setCursor(null)
    setRetryKey((value) => value + 1)
  }

  return (
    <main className="content-width admin-page">
      <div className="admin-heading">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Audit log</h1>
        </div>
        {!loading && !error && <p className="admin-count">{items.length} {items.length === 1 ? 'entry' : 'entries'}{loaded.nextCursor ? '+' : ''}</p>}
      </div>
      <div className="audit-filters">
        <label>
          Action
          <select value={filter.action} onChange={(event) => change('action', event.target.value)}>
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map((action) => <option key={action} value={action}>{action}</option>)}
          </select>
        </label>
        <label>
          Object
          <select value={filter.objectType} onChange={(event) => change('objectType', event.target.value)}>
            <option value="">All objects</option>
            {AUDIT_OBJECT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </label>
        <label>
          Object ID
          <input
            type="text"
            value={draft.objectId}
            placeholder="uuid of the asset, report or user"
            spellCheck={false}
            aria-invalid={!isAuditId(filter.objectId)}
            onChange={(event) => change('objectId', event.target.value)}
          />
        </label>
        <label>
          Done by (user ID)
          <input
            type="text"
            value={draft.actorId}
            placeholder="uuid of the user"
            spellCheck={false}
            aria-invalid={!isAuditId(filter.actorId)}
            onChange={(event) => change('actorId', event.target.value)}
          />
        </label>
      </div>
      {!idsValid && <p className="audit-id-hint" role="alert">An ID must be a full uuid, for example 3f2b8c1e-5a47-4d0e-9b1a-7c6d2e8f4a10.</p>}
      {loading && <StatusMessage kind="loading" title="Loading the audit log" />}
      {!loading && error && (
        <StatusMessage kind="error" title="Could not load the audit log" message={error}>
          <button type="button" className="button button-primary" onClick={retry}>Try again</button>
        </StatusMessage>
      )}
      {!loading && !error && idsValid && !items.length && (
        <StatusMessage kind="empty" title="No entries" message="Nothing has been logged for this filter yet." />
      )}
      {!loading && !error && idsValid && items.length > 0 && (
        <DataTable columns={COLUMNS} rows={items} getRowKey={(entry) => `${entry.service}:${entry.id}`} className="plain" />
      )}
      {!loading && !error && loaded.nextCursor && (
        <div className="audit-more">
          <button
            type="button"
            className="button button-secondary"
            disabled={loadingMore}
            onClick={() => { setLoadingMore(true); setCursor(loaded.nextCursor) }}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </main>
  )
}
