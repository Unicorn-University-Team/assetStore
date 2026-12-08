import { HttpError } from '@assetstore/shared';
import { prisma } from '../db/prisma';
import { Prisma, type Collection } from '../generated/prisma/client';

export type { Collection };

export const CollectionModel = {
  create(data: { ownerId: string; name: string; description: string }) {
    return prisma.collection.create({ data });
  },

  // Newest first; the id breaks ties so the order is always the same.
  listByOwner(ownerId: string) {
    return prisma.collection.findMany({ where: { ownerId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  },

  get (data : {collectionId: string, pageIndex: number, pageSize: number}){
    return prisma.collection.findUnique({
      where: {id: data.collectionId},
      include: {assets : {
        skip: data.pageIndex * data.pageSize,
        take: data.pageSize,
        orderBy: [{addedAt: 'asc'}, {assetId: 'asc'}]
      },
  }})
  },

  count(collectionId : string){
    return prisma.collectionAsset.count({
      where: {collectionId}
    })
  },

  findById(id: string) {
    return prisma.collection.findUnique({ where: { id } });
  },

  // Ids of all the assets of a collection, in the order they were added.
  listAssetIds(collectionId: string): Promise<string[]> {
    return prisma.collectionAsset
      .findMany({ where: { collectionId }, orderBy: [{ addedAt: 'asc' }, { assetId: 'asc' }], select: { assetId: true } })
      .then((rows) => rows.map((row) => row.assetId));
  },

  // AM collectionAsset DAO create (US-11). The asset can be in a collection only once: the primary key
  // (collectionId, assetId) refuses a second link, also when two requests come at the same time.
  async addAsset(collectionId: string, assetId: string): Promise<void> {
    try {
      await prisma.collectionAsset.create({ data: { collectionId, assetId } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HttpError(409, 'The asset is already in the collection');
      }
      throw error;
    }
  },

  // AM collectionAsset DAO delete (US-11.1): removes the link only, the asset stays. One query both checks and
  // deletes, so two requests at the same time cannot both report a removal. false = the asset was not in the collection.
  async removeAsset(collectionId: string, assetId: string): Promise<boolean> {
    const result = await prisma.collectionAsset.deleteMany({ where: { collectionId, assetId } });
    return result.count > 0;
  },
};
