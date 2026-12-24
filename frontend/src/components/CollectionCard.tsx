import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { COVER_SIZE, getCollectionCover, type CollectionCover, type CollectionCoverAsset, type CollectionSummary } from '../api/collections'
import { formatAge, formatDateTime } from '../formatDate'
import AssetTypeIcon from './AssetTypeIcon'

// One picture of the cover. Without an asset it is a grey tile; an asset without a picture shows its type.
function CoverTile({ asset }: { asset?: CollectionCoverAsset }) {
  const [failed, setFailed] = useState(false)
  if (!asset) return <span className="collection-cover-tile" />
  return (
    <span className={`collection-cover-tile cover-${asset.type}`}>
      {asset.previewUrl && !failed
        ? <img className="cover-preview" src={asset.previewUrl} alt="" onError={() => setFailed(true)} />
        : <AssetTypeIcon type={asset.type} />}
    </span>
  )
}

// A collection as a card: the pictures of its first assets (one big, two small), its name, size and age.
export default function CollectionCard({ collection }: { collection: CollectionSummary }) {
  const card = useRef<HTMLAnchorElement>(null)
  const [cover, setCover] = useState<CollectionCover | null>(null)

  // The list of collections has no pictures, so every card reads its own, only once it gets near the screen.
  useEffect(() => {
    const element = card.current
    if (!element) return
    const controller = new AbortController()
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      getCollectionCover(collection.id, controller.signal)
        .then((loaded) => { if (!controller.signal.aborted) setCover(loaded) })
        // The card still works without its pictures and count.
        .catch(() => undefined)
    }, { rootMargin: '200px' })
    observer.observe(element)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [collection.id])

  const total = cover?.total ?? collection.assetCount
  return (
    <Link ref={card} className="collection-card" to={`/my/collections/${encodeURIComponent(collection.id)}`}>
      <span className="collection-cover" aria-hidden="true">
        {Array.from({ length: COVER_SIZE }, (_, index) => {
          const asset = cover?.assets[index]
          return <CoverTile key={asset?.id ?? index} asset={asset} />
        })}
      </span>
      <strong className="collection-card-name" title={collection.name}>{collection.name}</strong>
      <span className="collection-card-meta">
        {total !== undefined && <strong>{total} {total === 1 ? 'asset' : 'assets'}</strong>}
        {collection.createdAt && <time dateTime={collection.createdAt} title={formatDateTime(collection.createdAt)}>{formatAge(collection.createdAt)}</time>}
      </span>
    </Link>
  )
}
