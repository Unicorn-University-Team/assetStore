import { HttpError } from '@assetstore/shared';
import { prisma } from '../db/prisma';
import type { Asset, Prisma } from '../generated/prisma/client';
import { AuditLogModel, diffFields } from './audit-log.model';
import { escapeLike } from '../utils/escapeLike';
import { TagModel } from './tag.model';

export type { Asset };

// Every asset the model returns comes with the names of its tags (AssetView.tagList).
const withTags = { tags: { select: { tag: { select: { name: true } } } } } as const;
export type AssetWithTags = Prisma.AssetGetPayload<{ include: typeof withTags }>;

export const ASSET_TYPES = ['2d', '3d', 'map', 'sound', 'environment'] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

// Upload whitelist (spec, non-functional requirements). Lower case, without the dot.
export const ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  // 2D
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'psd',
  // 3D
  'fbx', 'obj', 'mtl', 'gltf', 'glb', 'blend', 'stl', 'dae', '3ds',
  // sound
  'wav', 'mp3', 'ogg', 'flac',
  // maps, environments, bundles
  'zip', '7z', 'unitypackage', 'tmx',
]);

export type AssetInput = Pick<
  Asset,
  'name' | 'description' | 'type' | 'fileKey' | 'fileName' | 'fileSize' | 'contentType' | 'previewKey' | 'previewContentType'
>;
// description is optional: when it is not sent, it stays as it is.
// previewKey and previewContentType only with a new preview (AM asset/update step 7).
export type AssetUpdate = Pick<Asset, 'name'> & Partial<Pick<Asset, 'description' | 'previewKey' | 'previewContentType'>>;

export type Actor = { id: string; role: 'USER' | 'ADMIN' };

function canEdit(asset: Asset, actor: Actor): boolean {
  return asset.ownerId !== null && asset.ownerId === actor.id;
}

function canDelete(asset: Asset, actor: Actor): boolean {
  return canEdit(asset, actor) || actor.role === 'ADMIN';
}

// Tag names of an asset in alphabetical order, for comparing and for the audit log.
function tagNamesOf(asset: AssetWithTags): string[] {
  return asset.tags.map((link) => link.tag.name).sort();
}

export const AssetModel = {
  // Newest first (AM asset/list); id breaks ties so that paging never repeats or skips an asset.
  // ownerId = null lists everybody's assets. tagNames: only assets that have all of these tags (AND); empty = no filter,
  // an unknown tag = no assets.
  async findPage(options: {
    name: string;
    ownerId: string | null;
    tagNames: string[];
    pageIndex: number;
    pageSize: number;
  }) {
    const where: Prisma.AssetWhereInput = {
      ...(options.name ? { name: { contains: escapeLike(options.name), mode: 'insensitive' as const } } : {}),
      ...(options.ownerId ? { ownerId: options.ownerId } : {}),
      ...(options.tagNames.length > 0
        ? { AND: options.tagNames.map((name) => ({ tags: { some: { tag: { name } } } })) }
        : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.asset.findMany({
        where,
        include: withTags,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: options.pageIndex * options.pageSize,
        take: options.pageSize,
      }),
      prisma.asset.count({ where }),
    ]);
    return { items, total };
  },

  // Size of all stored files together, in bytes.
  async totalFileSize(): Promise<number> {
    const result = await prisma.asset.aggregate({ _sum: { fileSize: true } });
    return result._sum.fileSize ?? 0;
  },

  // US-8: ids of all assets of a user, so that community can delete their content before catalog deletes them.
  async findIdsByOwner(ownerId: string): Promise<string[]> {
    const assets = await prisma.asset.findMany({ where: { ownerId }, select: { id: true } });
    return assets.map((asset) => asset.id);
  },

  // US-8, AM asset DAO deleteByOwner: deletes all assets of a deleted account (their tags go with them) and returns
  // what is needed to remove their files. No audit log entry: content deleted for user/delete is not logged (AM).
  deleteByOwner(ownerId: string): Promise<Pick<Asset, 'id' | 'fileKey' | 'previewKey'>[]> {
    return prisma.$transaction(async (tx) => {
      const assets = await tx.asset.findMany({ where: { ownerId }, select: { id: true, fileKey: true, previewKey: true } });
      await tx.asset.deleteMany({ where: { id: { in: assets.map((asset) => asset.id) } } });
      return assets;
    });
  },

  // Name and owner only, for other services (GET /internal/assets).
  findSummaries(ids: string[]) {
    return prisma.asset.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, ownerId: true, type: true } });
  },

  findById(id: string): Promise<AssetWithTags | null> {
    return prisma.asset.findUnique({ where: { id }, include: withTags });
  },

  // US-1.1: links the asset to exactly these tags (normalized names, see normalizeTagList); missing tags are created.
  // In the caller's transaction, so a failure undoes the asset change too. Shared by create and, later, edit (US-2).
  async setTags(tx: Prisma.TransactionClient, assetId: string, names: string[]): Promise<void> {
    const tags = await TagModel.findExisting(tx, names);
    await tx.assetTag.deleteMany({ where: { assetId, tagId: { notIn: tags.map((tag) => tag.id) } } });
    await tx.assetTag.createMany({ data: tags.map((tag) => ({ assetId, tagId: tag.id })), skipDuplicates: true });
  },

  // Creating, updating and deleting write an audit log entry in the same transaction:
  // if the entry cannot be written, the change is undone (README, Audit log, rule 1).
  // The asset, its tags (all must exist, AM tagDoesNotExist) and the audit entry are saved together or not at all.
  create(input: AssetInput, tagNames: string[], actor: Actor): Promise<AssetWithTags> {
    return prisma.$transaction(async (tx) => {
      const asset = await tx.asset.create({ data: { ...input, ownerId: actor.id } });
      await AssetModel.setTags(tx, asset.id, tagNames);
      await AuditLogModel.create(tx, {
        action: 'assetCreated',
        objectType: 'asset',
        objectId: asset.id,
        actorId: actor.id,
      });
      return tx.asset.findUniqueOrThrow({ where: { id: asset.id }, include: withTags });
    });
  },

  // An update that changes nothing is not logged.
  // tagNames null = the tags stay as they are (a request without tagList).
  // Returns the asset before and after: the caller deletes the replaced preview from S3 once all is saved.
  update(
    id: string,
    input: AssetUpdate,
    actor: Actor,
    tagNames: string[] | null = null,
  ): Promise<{ before: AssetWithTags; after: AssetWithTags } | null> {
    return prisma.$transaction(async (tx) => {
      const before = await tx.asset.findUnique({ where: { id }, include: withTags });
      if (!before) return null;
      if (!canEdit(before, actor)) throw new HttpError(403, 'Only the owner can edit this asset');

      // updateMany, not update: an asset deleted in the meantime is a 404 (null), not an error.
      const { count } = await tx.asset.updateMany({ where: { id }, data: input });
      if (count === 0) return null;

      // US-2: the tags are replaced like at publishing; every tag must exist (AM asset/update step 6).
      if (tagNames !== null) await AssetModel.setTags(tx, id, tagNames);

      const after = await tx.asset.findUniqueOrThrow({ where: { id }, include: withTags });
      const changes = diffFields(before, after, ['name', 'description']);
      const oldTags = tagNamesOf(before);
      const newTags = tagNamesOf(after);
      if (oldTags.join(',') !== newTags.join(',')) changes.tags = { old: oldTags, new: newTags };
      if (Object.keys(changes).length > 0) {
        await AuditLogModel.create(tx, {
          action: 'assetUpdated',
          objectType: 'asset',
          objectId: id,
          changes,
          actorId: actor.id,
        });
      }
      return { before, after };
    });
  },

  // Only the server changes downloadCount (spec, AST-4).
  async incrementDownloads(id: string): Promise<void> {
    await prisma.asset.update({ where: { id }, data: { downloadCount: { increment: 1 } } });
  },

  // Authorize and write the audit entry before deleting community content. Keep the catalog transaction
  // open until cleanup succeeds, so a community failure restores the asset, tags and audit state.
  // Files are removed by the caller only after this transaction commits.
  remove(id: string, actor: Actor, deleteContent: (assetId: string) => Promise<void>): Promise<Asset | null> {
    return prisma.$transaction(async (tx) => {
      const asset = await tx.asset.findUnique({ where: { id } });
      if (!asset) return null;
      if (!canDelete(asset, actor)) throw new HttpError(403, 'Only the owner or an admin can delete this asset');
      await tx.asset.delete({ where: { id } });
      await AuditLogModel.create(tx, { action: 'assetDeleted', objectType: 'asset', objectId: id, actorId: actor.id });
      await deleteContent(id);
      return asset;
    });
  },
};
