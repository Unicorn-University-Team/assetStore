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

type CollectionListResponse = { itemList: CollectionSummary[] }

export function listMyCollections(signal?: AbortSignal): Promise<CollectionSummary[]> {
  return apiGet<CollectionListResponse>('/collections', signal).then((response) => response.itemList)
}

export function createCollection(input: CreateCollectionInput): Promise<CollectionSummary> {
  return apiPost<CollectionSummary>('/collections', input)
}
