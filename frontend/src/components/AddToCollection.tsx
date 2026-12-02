import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ApiError, describeFailure } from '../api/client'
import { addAssetToCollection, listMyCollections, type CollectionSummary } from '../api/collections'
import { useAuth } from '../auth/auth-context'
import InlineError from './InlineError'
import { useModal } from './useModal'

type DialogProps = {
  assetName: string
  onClose: () => void
  onAdded: (collection: CollectionSummary) => void
}

// US-11: the signed-in user picks one of their collections and the asset is added to it.
function AddDialog({ assetId, assetName, onClose, onAdded }: DialogProps & { assetId: string }) {
  const id = useId()
  const dialog = useRef<HTMLElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  useModal(dialog)
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const [selected, setSelected] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = useCallback(() => {
    if (!busy) onClose()
  }, [busy, onClose])

  useEffect(() => {
    const controller = new AbortController()
    listMyCollections(controller.signal)
      .then((items) => {
        setCollections(items)
        setSelected((current) => current || items[0]?.id || '')
        setLoadError('')
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setCollections([])
        setLoadError(describeFailure(cause, 'Could not load your collections.').message)
      })
    return () => controller.abort()
  }, [retryKey])

  useEffect(() => {
    if (collections?.length) select.current?.focus()
  }, [collections])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [close])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !selected) return
    const collection = collections?.find((item) => item.id === selected)
    if (!collection) return
    setBusy(true)
    setFormError('')
    try {
      await addAssetToCollection(collection.id, assetId)
      onAdded(collection)
    } catch (cause: unknown) {
      setFormError(cause instanceof ApiError && cause.message
        ? cause.message
        : 'The asset could not be added to the collection.')
      setBusy(false)
    }
  }

  const empty = collections !== null && collections.length === 0 && !loadError

  return (
    <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <section ref={dialog} className="confirm-dialog collection-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <div className="collection-dialog-head">
          <div>
            <h2 id={`${id}-title`}>Add to collection</h2>
            <p className="collection-dialog-asset">{assetName}</p>
          </div>
          <button type="button" className="dialog-close" onClick={close} disabled={busy} aria-label="Close">×</button>
        </div>
        {loadError && (
          <>
            <InlineError message={loadError} />
            <div className="dialog-actions">
              <button type="button" className="button button-secondary" onClick={() => { setLoadError(''); setCollections(null); setRetryKey((value) => value + 1) }}>Try again</button>
            </div>
          </>
        )}
        {collections === null && !loadError && <p className="collection-empty">Loading your collections…</p>}
        {empty && (
          <p className="collection-empty">
            You have no collections yet. <Link to="/my/collections" onClick={close}>Create one</Link> to keep assets for a game together.
          </p>
        )}
        {collections !== null && collections.length > 0 && (
          <form onSubmit={(event) => { void submit(event) }}>
            {formError && <InlineError message={formError} />}
            <label htmlFor={`${id}-collection`}>
              Collection
              <select
                ref={select}
                id={`${id}-collection`}
                value={selected}
                disabled={busy}
                onChange={(event) => { setSelected(event.target.value); setFormError('') }}
              >
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>{collection.name}</option>
                ))}
              </select>
            </label>
            <div className="dialog-actions">
              <button type="submit" className="button button-primary" disabled={busy || !selected}>
                {busy ? 'Adding…' : 'Add'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}

export default function AddToCollection({ assetId, assetName }: { assetId: string; assetName: string }) {
  const { user, status } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null)

  function start() {
    if (status === 'loading') return
    if (!user) {
      navigate('/login', { state: { from: location.pathname } })
      return
    }
    setOpen(true)
  }

  return (
    <>
      <button type="button" className="button button-secondary collection-button" onClick={start} disabled={status === 'loading'}>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 2.5 H12 V13.5 L8 10.5 L4 13.5 Z" />
        </svg>
        Add to collection
      </button>
      {added && (
        <p className="collection-note" role="status">
          Added to {added.name}. <Link to={`/my/collections/${encodeURIComponent(added.id)}`}>View collection</Link>
        </p>
      )}
      {open && (
        <AddDialog
          assetId={assetId}
          assetName={assetName}
          onClose={() => setOpen(false)}
          onAdded={(collection) => {
            setAdded({ id: collection.id, name: collection.name })
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
