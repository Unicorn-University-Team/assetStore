import { prisma } from '../db/prisma';
import { deleteAssetsContent, type DeletedAssetContent } from './asset-content.model';

export interface DeletedUserContent {
  reviews: number;
  collections: number;
  reports: number;
  // What went with the deleted assets of the user (reviews and collection links of other users, reports about them).
  assets: DeletedAssetContent;
}

// Everything community keeps about one user. Identity owns the account; this service only reacts to its deletion.
export const UserContentModel = {
  // US-8, AM user/delete step 6 (review deleteByAuthor, collection deleteByOwner, report deleteOpenByAuthor), in one
  // transaction: the user's reviews, collections (their links go with them) and open reports filed by the user go;
  // reports the user filed that an admin already decided stay as moderation history. assetIds are the assets catalog
  // deleted for this user: their content goes by the US-3 rule. Running it again changes nothing.
  deleteByUser(userId: string, assetIds: string[]): Promise<DeletedUserContent> {
    return prisma.$transaction(async (tx) => {
      const reviews = await tx.review.deleteMany({ where: { authorId: userId } });
      const collections = await tx.collection.deleteMany({ where: { ownerId: userId } });
      const reports = await tx.report.deleteMany({ where: { authorId: userId, status: 'open' } });
      const assets = await deleteAssetsContent(tx, assetIds);
      return { reviews: reviews.count, collections: collections.count, reports: reports.count, assets };
    });
  },
};
