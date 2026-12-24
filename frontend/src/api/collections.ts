import { getAsset } from './assets'
import { apiDelete, apiGet, apiPost } from './client'

export type CollectionSummary = {
  id: string
  ownerId: string
  name: string
  description: string
  assetCount?: number
  createdAt?: string
}

export type CreateCollectionInput = { name: string; description?: string }

type CollectionListResponse = { itemList: CollectionSummary[] }

export type CollectionAssetSummary = { id: string; name: string; type: string }
export type CollectionDetails = CollectionSummary & {
  assetList: CollectionAssetSummary[]
  pageInfo: { pageIndex: number; pageSize: number; total: number }
}
export type CollectionAssetPage = {
  collection: CollectionDetails
  page: number
  pageSize: number
  total: number
}

export function listMyCollections(signal?: AbortSignal): Promise<CollectionSummary[]> {
  return apiGet<CollectionListResponse>('/collections', signal).then((response) => response.itemList)
}

export function createCollection(input: CreateCollectionInput): Promise<CollectionSummary> {
  return apiPost<CollectionSummary>('/collections', input)
}

export async function getCollection(id: string, page = 1, signal?: AbortSignal): Promise<CollectionAssetPage> {
  const pageSize = 20
  const query = new URLSearchParams({ pageIndex: String(Math.max(0, page - 1)), pageSize: String(pageSize) })
  const collection = await apiGet<CollectionDetails>(`/collections/${encodeURIComponent(id)}?${query}`, signal)
  return {
    collection,
    page: collection.pageInfo.pageIndex + 1,
    pageSize: collection.pageInfo.pageSize,
    total: collection.pageInfo.total,
  }
}

// The first assets of a collection with their preview images, for the cover of its card.
export const COVER_SIZE = 3
export type CollectionCoverAsset = CollectionAssetSummary & { previewUrl: string | null }
export type CollectionCover = { assets: CollectionCoverAsset[]; total: number }

// The collection knows only the id, name and type of its assets; the preview image comes from the catalogue.
export async function getCollectionCover(id: string, signal?: AbortSignal): Promise<CollectionCover> {
  const query = new URLSearchParams({ pageIndex: '0', pageSize: String(COVER_SIZE) })
  const collection = await apiGet<CollectionDetails>(`/collections/${encodeURIComponent(id)}?${query}`, signal)
  const assets = await Promise.all(collection.assetList.map(async (asset) => {
    // One asset that fails to load only loses its picture, not the whole cover.
    const previewUrl = await getAsset(asset.id, signal).then((full) => full.previewUrl, () => null)
    return { ...asset, previewUrl }
  }))
  return { assets, total: collection.pageInfo.total }
}

// US-11: the owner adds a published asset to one of their collections.
export function addAssetToCollection(collectionId: string, assetId: string): Promise<void> {
  return apiPost(`/collections/${encodeURIComponent(collectionId)}/assets`, { assetId }).then(() => undefined)
}

// US-11.1: the owner takes an asset out of the collection. The asset itself stays in the catalogue.
export function removeAssetFromCollection(collectionId: string, assetId: string): Promise<void> {
  return apiDelete(`/collections/${encodeURIComponent(collectionId)}/assets/${encodeURIComponent(assetId)}`)
}
