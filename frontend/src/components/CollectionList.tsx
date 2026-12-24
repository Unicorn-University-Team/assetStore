import type { CollectionSummary } from '../api/collections'
import CollectionCard from './CollectionCard'

// The logged-in user's collections as a grid of cards.
export default function CollectionList({ collections }: { collections: CollectionSummary[] }) {
  return (
    <ul className="collection-list">
      {collections.map((collection) => (
        <li key={collection.id}><CollectionCard collection={collection} /></li>
      ))}
    </ul>
  )
}
