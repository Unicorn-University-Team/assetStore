import { apiGet, apiPost } from './client'

export type CollectionSummary = {
  id: string
  ownerId: string
  name: string
  description: string
  assetCount?: number
  createdAt?: string
}

export type CreateCollectionInput = { name: string; description?: string }

// What GET /api/collections/:id and POST /api/collections/:id/assets return for each asset.
export type CollectionAsset = { id: string; name: string; type: string }

export type CollectionDetail = CollectionSummary & {
  assetList: CollectionAsset[]
  pageInfo: { pageIndex: number; pageSize: number; total: number }
}

type CollectionListResponse = { itemList: CollectionSummary[] }

export function listMyCollections(signal?: AbortSignal): Promise<CollectionSummary[]> {
  return apiGet<CollectionListResponse>('/collections', signal).then((response) => response.itemList)
}

export function createCollection(input: CreateCollectionInput): Promise<CollectionSummary> {
  return apiPost<CollectionSummary>('/collections', input)
}

// The owner's collection, with one page of its assets (US-11: the collection detail).
export function getCollection(id: string, page = 1, signal?: AbortSignal): Promise<CollectionDetail> {
  const query = new URLSearchParams({ pageIndex: String(Math.max(0, page - 1)), pageSize: '20' })
  return apiGet<CollectionDetail>(`/collections/${encodeURIComponent(id)}?${query}`, signal)
}

// US-11: the owner adds a published asset to one of their collections.
export function addAssetToCollection(collectionId: string, assetId: string): Promise<void> {
  return apiPost(`/collections/${encodeURIComponent(collectionId)}/assets`, { assetId }).then(() => undefined)
}
