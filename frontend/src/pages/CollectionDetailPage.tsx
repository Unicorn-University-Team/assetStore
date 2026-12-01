import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { describeFailure } from '../api/client'
import { getCollection, type CollectionAssetPage } from '../api/collections'
import Pagination from '../components/Pagination'
import StatusMessage from '../components/StatusMessage'
import { usePageTitle } from '../usePageTitle'

const TYPE_NAMES: Record<string, string> = {
  '2d': '2D', '3d': '3D', map: 'Map', sound: 'Sound', environment: 'Environment',
}

export default function CollectionDetailPage() {
  const { id = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedPage = Math.max(1, Number(searchParams.get('page')) || 1)
  const [loaded, setLoaded] = useState<{ key: string; data?: CollectionAssetPage; error?: string; status?: number } | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const key = `${id}:${requestedPage}`

  useEffect(() => {
    const controller = new AbortController()
    getCollection(id, requestedPage, controller.signal)
      .then((data) => setLoaded({ key, data }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        const failure = describeFailure(cause, 'Could not load this collection.')
        setLoaded({ key, error: failure.message, status: failure.status })
      })
    return () => controller.abort()
  }, [id, requestedPage, retryKey, key])

  const current = loaded?.key === key ? loaded : null
  const collection = current?.data?.collection
  const missing = current?.status === 404
  usePageTitle(collection?.name ?? (missing ? 'Collection not found' : 'Collection'))

  function changePage(page: number) {
    setSearchParams(page === 1 ? {} : { page: String(page) })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const backLink = <Link className="button button-secondary" to="/my/collections">My collections</Link>
  if (current?.error) {
    return (
      <main className="content-width workspace-page page-state">
        <div className="breadcrumbs"><Link to="/my/collections">My collections</Link><span>/</span><span>Collection</span></div>
        {missing ? (
          <StatusMessage kind="missing" heading="h1" title="Collection not found" message="This collection may have been removed or is unavailable to your account.">{backLink}</StatusMessage>
        ) : (
          <StatusMessage kind="error" heading="h1" title="Could not load this collection" message={current.error}>
            <button type="button" className="button button-primary" onClick={() => { setLoaded(null); setRetryKey((value) => value + 1) }}>Try again</button>
            {backLink}
          </StatusMessage>
        )}
      </main>
    )
  }

  if (!collection) return <main className="content-width workspace-page page-state"><StatusMessage kind="loading" title="Loading collection" /></main>

  return (
    <main className="content-width workspace-page collection-detail-page">
      <div className="breadcrumbs"><Link to="/my/collections">My collections</Link><span>/</span><span>{collection.name}</span></div>
      <header className="collection-detail-heading">
        <div>
          <p className="eyebrow">Private collection</p>
          <h1>{collection.name}</h1>
          {collection.description && <p className="collection-detail-description">{collection.description}</p>}
        </div>
        <p className="workspace-count">{current.data?.total ?? 0} {(current.data?.total ?? 0) === 1 ? 'asset' : 'assets'}</p>
      </header>

      {current.data?.total === 0 ? (
        <StatusMessage kind="empty" title="This collection is empty" message="Add assets to this collection from an asset’s detail page.">{backLink}</StatusMessage>
      ) : current.data?.collection.assetList.length === 0 ? (
        <StatusMessage kind="empty" title="No assets on this page" message="The collection may have changed since this page was opened.">
          <button type="button" className="button button-primary" onClick={() => changePage(1)}>Go to first page</button>
        </StatusMessage>
      ) : (
        <>
          <ul className="collection-assets-list">
            {current.data?.collection.assetList.map((asset) => (
              <li key={asset.id}>
                <Link className="collection-asset-link" to={`/assets/${encodeURIComponent(asset.id)}`}>
                  <span className="collection-asset-mark" aria-hidden="true">↗</span>
                  <span className="collection-asset-copy"><strong>{asset.name}</strong><span>{TYPE_NAMES[asset.type.toLowerCase()] ?? asset.type}</span></span>
                  <span className="collection-asset-open">View asset</span>
                </Link>
              </li>
            ))}
          </ul>
          {current.data && <Pagination page={current.data.page} pageSize={current.data.pageSize} total={current.data.total} onChange={changePage} label="Collection pages" />}
        </>
      )}
    </main>
  )
}
