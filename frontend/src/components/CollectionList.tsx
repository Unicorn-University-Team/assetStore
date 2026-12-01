import type { CollectionSummary } from '../api/collections'
import { Link } from 'react-router-dom'

function formatAssetCount(count: number): string {
  return `${count} ${count === 1 ? 'asset' : 'assets'}`
}

// The logged-in user's collections: name, description and number of assets.
export default function CollectionList({ collections }: { collections: CollectionSummary[] }) {
  return (
    <ul className="collection-list">
      {collections.map((collection) => (
        <li key={collection.id}>
          <div className="collection-main">
            <Link className="collection-name-link" to={`/my/collections/${encodeURIComponent(collection.id)}`}>
              <strong>{collection.name}</strong>
            </Link>
            {collection.description && <p className="collection-description">{collection.description}</p>}
          </div>
          {collection.assetCount !== undefined && (
            <span className="collection-count">{formatAssetCount(collection.assetCount)}</span>
          )}
        </li>
      ))}
    </ul>
  )
}
