import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getAsset, type Asset } from '../api/assets'
import { describeFailure } from '../api/client'
import { getCollection, type CollectionAsset, type CollectionDetail } from '../api/collections'
import AssetCard from '../components/AssetCard'
import AssetTypeIcon from '../components/AssetTypeIcon'
import Pagination from '../components/Pagination'
import StatusMessage from '../components/StatusMessage'
import { usePageTitle } from '../usePageTitle'

const TYPE_LABELS: Record<string, string> = {
  '2d': '2D', '3d': '3D', map: 'Map', sound: 'Sound', environment: 'Environment',
}

type ShownAsset =
  | { kind: 'full'; asset: Asset }
  | { kind: 'summary'; asset: CollectionAsset }

type LoadState =
  | { status: 'error'; message: string; code: number }
  | { status: 'ready'; collection: CollectionDetail; assets: ShownAsset[] }

// A card from the collection payload when the catalogue cannot return the full asset.
function SummaryCard({ asset }: { asset: CollectionAsset }) {
  return (
    <Link className="asset-card" to={`/assets/${encodeURIComponent(asset.id)}`}>
      <span className={`asset-cover cover-${asset.type}`} aria-hidden="true" />
      <span className="asset-card-body">
        <span className="asset-card-type"><AssetTypeIcon type={asset.type} />{TYPE_LABELS[asset.type] ?? asset.type}</span>
        <strong className="asset-card-title">{asset.name}</strong>
      </span>
    </Link>
  )
}

export default function CollectionDetailPage() {
  const { id = '' } = useParams()
  const [page, setPage] = useState(1)
  const [pageOf, setPageOf] = useState(id)
  const [retryKey, setRetryKey] = useState(0)
  const [loaded, setLoaded] = useState<(LoadState & { id: string; page: number }) | null>(null)

  if (pageOf !== id) {
    setPageOf(id)
    setPage(1)
  }
  const requestPage = pageOf === id ? page : 1

  useEffect(() => {
    const controller = new AbortController()
    const requestId = id
    getCollection(requestId, requestPage, controller.signal)
      .then(async (collection) => {
        const assets = await Promise.all(collection.assetList.map(async (item): Promise<ShownAsset> => {
          try {
            return { kind: 'full', asset: await getAsset(item.id, controller.signal) }
          } catch (cause: unknown) {
            if (controller.signal.aborted) throw cause
            return { kind: 'summary', asset: item }
          }
        }))
        if (!controller.signal.aborted) setLoaded({ id: requestId, page: requestPage, status: 'ready', collection, assets })
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        const failure = describeFailure(cause, 'Could not load this collection.')
        setLoaded({ id: requestId, page: requestPage, status: 'error', message: failure.message, code: failure.status })
      })
    return () => controller.abort()
  }, [id, requestPage, retryKey])

  const state = loaded?.id === id && loaded.page === requestPage ? loaded : null
  const collection = state?.status === 'ready' ? state.collection : null
  const missing = state?.status === 'error' && (state.code === 404 || state.code === 403)
  usePageTitle(collection?.name ?? (missing ? 'Collection not found' : state?.status === 'error' ? 'Could not load collection' : 'Collection'))

  const breadcrumbs = (
    <div className="breadcrumbs">
      <Link to="/my/collections">My collections</Link>
      <span>/</span>
      <span>{collection?.name ?? 'Collection'}</span>
    </div>
  )

  if (!state) {
    return (
      <main className="content-width page-state">
        {breadcrumbs}
        <StatusMessage kind="loading" title="Loading collection" />
      </main>
    )
  }

  if (state.status === 'error') {
    return (
      <main className="content-width page-state">
        {breadcrumbs}
        {missing ? (
          <StatusMessage kind="missing" heading="h1" title="Collection not found" message="This collection does not exist, or it belongs to someone else.">
            <Link className="button button-primary" to="/my/collections">Back to my collections</Link>
          </StatusMessage>
        ) : (
          <StatusMessage kind="error" heading="h1" title="Could not load this collection" message={state.message}>
            <button type="button" className="button button-primary" onClick={() => { setLoaded(null); setRetryKey((value) => value + 1) }}>Try again</button>
            <Link className="button button-secondary" to="/my/collections">Back to my collections</Link>
          </StatusMessage>
        )}
      </main>
    )
  }

  const total = state.collection.pageInfo.total
  return (
    <main className="content-width workspace-page">
      {breadcrumbs}
      <div className="workspace-heading">
        <div>
          <h1>{state.collection.name}</h1>
          <p className="workspace-count">{total} {total === 1 ? 'asset' : 'assets'}</p>
        </div>
      </div>
      {state.collection.description && <p className="collection-detail-description">{state.collection.description}</p>}
      {state.assets.length === 0 ? (
        <StatusMessage kind="empty" title="This collection is empty" message="Open an asset and choose Add to collection.">
          <Link className="button button-primary" to="/">Browse the catalogue</Link>
        </StatusMessage>
      ) : (
        <>
          <div className="asset-grid">
            {state.assets.map((item) => item.kind === 'full'
              ? <AssetCard key={item.asset.id} asset={item.asset} />
              : <SummaryCard key={item.asset.id} asset={item.asset} />)}
          </div>
          <Pagination
            page={state.collection.pageInfo.pageIndex + 1}
            pageSize={state.collection.pageInfo.pageSize}
            total={total}
            onChange={setPage}
            label="Collection pages"
          />
        </>
      )}
    </main>
  )
}
