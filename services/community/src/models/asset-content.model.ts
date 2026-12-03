import type { Prisma } from '../generated/prisma/client';
import { prisma } from '../db/prisma';

export interface DeletedAssetContent {
  reviews: number;
  collectionLinks: number;
  reports: number;
  keptReports: number;
}

// US-3 rule for deleted assets, in the caller's transaction (also used by user/delete for the assets of a deleted user):
// the reviews and the collection links go, open and rejected reports go, resolved reports stay as moderation history
// with assetId set to null and their copied assetName kept. Running it again for the same assets changes nothing.
export async function deleteAssetsContent(tx: Prisma.TransactionClient, assetIds: string[]): Promise<DeletedAssetContent> {
  const assetId = { in: assetIds };
  const reviews = await tx.review.deleteMany({ where: { assetId } });
  const collectionLinks = await tx.collectionAsset.deleteMany({ where: { assetId } });
  const reports = await tx.report.deleteMany({ where: { assetId, status: { in: ['open', 'rejected'] } } });
  const keptReports = await tx.report.updateMany({ where: { assetId, status: 'resolved' }, data: { assetId: null } });
  return {
    reviews: reviews.count,
    collectionLinks: collectionLinks.count,
    reports: reports.count,
    keptReports: keptReports.count,
  };
}

// Everything community keeps about one asset. Catalog owns the asset; this service only reacts to its deletion.
export const AssetContentModel = {
  // US-3, AM asset/delete step 5 (review, collectionAsset and report DAO deleteByAsset), in one transaction.
  deleteByAsset(assetId: string): Promise<DeletedAssetContent> {
    return prisma.$transaction((tx) => deleteAssetsContent(tx, [assetId]));
  },
};
