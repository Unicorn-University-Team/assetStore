import type { Request, Response } from 'express';
import { HttpError } from '@assetstore/shared';
import { CollectionModel, type Collection } from '../models/collection.model';
import { CatalogClient } from '../clients/catalog.client';

const NAME_MAX_LENGTH = 100;
const DESCRIPTION_MAX_LENGTH = 2000;
// AM collectionAsset Limit List: maxAssetsPerCollection.
const MAX_ASSETS_PER_COLLECTION = 1000;
// catalog /internal/assets answers at most this many ids at once.
const SUMMARY_BATCH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Whole number from the query string. max = null means no upper limit.
function readInteger(field: string, value: unknown, min: number, max: number | null, fallback: number): number {
  if (value === undefined) return fallback;
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < min || (max !== null && number > max)) {
    const range = max === null ? `>= ${min}` : `from ${min} to ${max}`;
    throw new HttpError(400, `"${field}" must be an integer ${range}`);
  }
  return number;
}

// Required, trimmed, 1 to 100 characters.
function readName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name.length === 0 || name.length > NAME_MAX_LENGTH) {
    throw new HttpError(400, `"name" must be from 1 to ${NAME_MAX_LENGTH} characters`);
  }
  return name;
}

// Optional, trimmed, at most 2000 characters; missing or null = empty.
function readDescription(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, '"description" must be a string');
  const description = value.trim();
  if (description.length > DESCRIPTION_MAX_LENGTH) {
    throw new HttpError(400, `"description" must be at most ${DESCRIPTION_MAX_LENGTH} characters`);
  }
  return description;
}


function readId(value: unknown): string{
  if(typeof value !== 'string' || !UUID.test(value)) {
    throw new HttpError(400, 'invalid ID.');
  }
    return value;
}


// Name and type of each asset, in the given order; an asset deleted in the meantime is left out.
async function assetListOf(assetIds: string[]) {
  const summaries = new Map<string, { id: string; name: string; type: string }>();
  for (let start = 0; start < assetIds.length; start += SUMMARY_BATCH) {
    const batch = await CatalogClient.assetSummaries(assetIds.slice(start, start + SUMMARY_BATCH));
    batch.forEach((asset, id) => summaries.set(id, asset));
  }
  return assetIds
    .map((assetId) => summaries.get(assetId))
    .filter((asset) => asset !== undefined)
    .map((asset) => ({ id: asset.id, name: asset.name, type: asset.type }));
}

function toCollectionView(collection: Collection) {
  return {
    id: collection.id,
    ownerId: collection.ownerId,
    name: collection.name,
    description: collection.description,
    createdAt: collection.createdAt,
  };
}

export const CollectionController = {
  // COL-1, POST /api/collections: { name, description? }. The owner is the logged-in user.
  async create(req: Request, res: Response) {
    const ownerId: string = res.locals.userId;
    const body = (req.body ?? {}) as { name?: unknown; description?: unknown };
    const name = readName(body.name);
    const description = readDescription(body.description);

    const collection = await CollectionModel.create({ ownerId, name, description });
    res.status(201).json(toCollectionView(collection));
  },

  // GET /api/collections: the logged-in user's own collections, newest first.
  async listMy(_req: Request, res: Response) {
    const collections = await CollectionModel.listByOwner(res.locals.userId);
    res.json({ itemList: collections.map(toCollectionView) });
  },

  // returns the collection; the system checks that the user is its owner
  async get(req: Request, res: Response){
    const collectionId = readId(req.params.id);

    const pageIndex = readInteger('pageIndex',req.query.pageIndex, 0, null, 0);
    const pageSize= readInteger('pageSize',req.query.pageSize, 1, 100, 20);

    const collection = await CollectionModel.get({collectionId, pageIndex, pageSize}); //returns one collection
    if(collection === null) {
      throw new HttpError(404, 'collection not found.');
    }
    if(collection.ownerId !== res.locals.userId) throw new HttpError(403, 'user is not a collection owner.')

    const total = await CollectionModel.count(collectionId);

    const assetIds = collection.assets.map((assets)=> assets.assetId); //returns [] of asset ids

    const assetSummaries = await CatalogClient.assetSummaries(assetIds); //returns Map with assetId, name, ownerId, type
    const assetList = assetIds
      .map((assetId) => assetSummaries
      .get(assetId)).filter((asset) =>  asset !== undefined) // filter non-undefined values
      .map((asset)=> ({id: asset.id, name: asset.name, type: asset.type})); // form a DTO


    return res.status(200).json({
      id: collection.id, 
      ownerId: collection.ownerId, 
      name: collection.name, 
      description: collection.description, 
      createdAt: collection.createdAt, 
      assetList,
      pageInfo:{
        pageIndex,
        pageSize,
        total
      }})

  },

  // US-11, AM collection/addAsset, POST /api/collections/:id/assets { assetId }: the owner adds an existing asset
  // to the collection, once. -> the collection with all its assets (assetList: id, name, type).
  async addAsset(req: Request<{ id: string }>, res: Response) {
    const collectionId = readId(req.params.id).toLowerCase();
    const body = (req.body ?? {}) as { assetId?: unknown };
    if (typeof body.assetId !== 'string' || !UUID.test(body.assetId)) {
      throw new HttpError(400, '"assetId" must be a UUID');
    }
    const assetId = body.assetId.toLowerCase();

    const collection = await CollectionModel.findById(collectionId);
    if (!collection) throw new HttpError(404, 'Collection does not exist');
    // Also for an admin: only the owner can change the collection (AM userNotOwner).
    if (collection.ownerId !== res.locals.userId) throw new HttpError(403, 'Only the owner can change the collection');

    const asset = (await CatalogClient.assetSummaries([assetId])).get(assetId);
    if (!asset) throw new HttpError(404, 'Asset does not exist');

    const assetIds = await CollectionModel.listAssetIds(collectionId);
    if (assetIds.includes(assetId)) throw new HttpError(409, 'The asset is already in the collection');
    if (assetIds.length >= MAX_ASSETS_PER_COLLECTION) {
      throw new HttpError(409, `A collection can have at most ${MAX_ASSETS_PER_COLLECTION} assets`);
    }
    await CollectionModel.addAsset(collectionId, assetId);

    res.status(201).json({ ...toCollectionView(collection), assetList: await assetListOf([...assetIds, assetId]) });
  },

  // US-11.1, AM collection/removeAsset, DELETE /api/collections/:id/assets/:assetId: the owner takes an asset out of
  // the collection; the asset itself stays in the catalogue. -> the collection with the assets left in it.
  async removeAsset(req: Request<{ id: string; assetId: string }>, res: Response) {
    const collectionId = readId(req.params.id).toLowerCase();
    const assetId = readId(req.params.assetId).toLowerCase();

    const collection = await CollectionModel.findById(collectionId);
    if (!collection) throw new HttpError(404, 'Collection does not exist');
    // Also for an admin: only the owner can change the collection (AM userNotOwner).
    if (collection.ownerId !== res.locals.userId) throw new HttpError(403, 'Only the owner can change the collection');

    // No call to catalog: the link is in this database, and an asset deleted in the catalogue can still be taken out.
    const removed = await CollectionModel.removeAsset(collectionId, assetId);
    if (!removed) throw new HttpError(404, 'The asset is not in the collection');

    res.json({ ...toCollectionView(collection), assetList: await assetListOf(await CollectionModel.listAssetIds(collectionId)) });
  },
};
