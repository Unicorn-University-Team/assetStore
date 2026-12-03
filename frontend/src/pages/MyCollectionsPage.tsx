import { useEffect, useState, type FormEvent } from 'react'
import { describeFailure } from '../api/client'
import { createCollection, listMyCollections, type CollectionSummary } from '../api/collections'
import CollectionList from '../components/CollectionList'
import FormField from '../components/FormField'
import InlineError from '../components/InlineError'
import StatusMessage from '../components/StatusMessage'
import { usePageTitle } from '../usePageTitle'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; collections: CollectionSummary[] }

export default function MyCollectionsPage() {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [retryKey, setRetryKey] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [nameError, setNameError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  usePageTitle('My collections')

  useEffect(() => {
    const controller = new AbortController()
    listMyCollections(controller.signal)
      .then((collections) => setState({ status: 'ready', collections }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ status: 'error', message: describeFailure(cause, 'Could not load your collections.').message })
      })
    return () => controller.abort()
  }, [retryKey])

  function retry() {
    setState({ status: 'loading' })
    setRetryKey((value) => value + 1)
  }

  function toggleForm() {
    setFormOpen((open) => !open)
    setNameError('')
    setFormError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanName = name.trim()
    setFormError('')
    if (!cleanName) {
      setNameError('Enter a collection name.')
      return
    }
    if (cleanName.length > 100) {
      setNameError('Use at most 100 characters.')
      return
    }

    setNameError('')
    setSaving(true)
    try {
      const collection = await createCollection({ name: cleanName, description: description.trim() })
      setState((current) => current.status === 'ready'
        ? { status: 'ready', collections: [collection, ...current.collections] }
        : current)
      setName('')
      setDescription('')
      setFormOpen(false)
    } catch (cause: unknown) {
      setFormError(describeFailure(cause, 'Could not create the collection.').message)
    } finally {
      setSaving(false)
    }
  }

  function closeForm() {
    if (saving) return
    setFormOpen(false)
    setName('')
    setDescription('')
    setNameError('')
    setFormError('')
  }

  return (
    <main className="content-width workspace-page">
      <div className="workspace-heading">
        <div>
          <h1>My collections</h1>
          {state.status === 'ready' && (
            <p className="workspace-count">{state.collections.length} {state.collections.length === 1 ? 'collection' : 'collections'}</p>
          )}
        </div>
        {state.status === 'ready' && (
          <button type="button" className="button button-primary" onClick={toggleForm} aria-expanded={formOpen} disabled={saving}>
            {formOpen ? 'Close form' : 'New collection'}
          </button>
        )}
      </div>
      {formOpen && state.status === 'ready' && (
        <form id="collection-create-form" className="asset-form collection-form" onSubmit={(event) => { void submit(event) }} noValidate>
          <h2>Create a collection</h2>
          <p className="field-hint">Collections are private and belong to your account.</p>
          {formError && <InlineError message={formError} />}
          <FormField
            id="collection-name"
            label="Name"
            requiredMark
            required
            maxLength={100}
            value={name}
            error={nameError}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value)
              if (nameError) setNameError('')
            }}
          />
          <FormField id="collection-description" label="Description">
            <textarea
              id="collection-description"
              value={description}
              maxLength={2000}
              rows={3}
              disabled={saving}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          <div className="form-actions collection-form-actions">
            <button type="button" className="button button-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
            <button type="submit" className="button button-primary publish-button" disabled={saving}>
              {saving ? 'Creating…' : 'Create collection'}
            </button>
          </div>
        </form>
      )}
      {state.status === 'loading' && <StatusMessage kind="loading" title="Loading your collections" />}
      {state.status === 'error' && (
        <StatusMessage kind="error" title="Could not load your collections" message={state.message}>
          <button type="button" className="button button-primary" onClick={retry}>Try again</button>
        </StatusMessage>
      )}
      {state.status === 'ready' && state.collections.length === 0 && (
        <StatusMessage kind="empty" title="You have no collections yet" message="Create a private collection to organize assets for a game." />
      )}
      {state.status === 'ready' && state.collections.length > 0 && <CollectionList collections={state.collections} />}
    </main>
  )
}
