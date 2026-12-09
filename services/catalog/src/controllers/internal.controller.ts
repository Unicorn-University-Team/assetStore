import { HttpError, parseAuditLogQuery } from '@assetstore/shared';
import type { Request, Response } from 'express';
import { AuditLogModel } from '../models/audit-log.model';
import { AssetModel } from '../models/asset.model';
import { FileStorage } from '../storage/file-storage';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;

// Answers for other services (community...), not for the browser. See src/routes/internal.routes.ts.
export const InternalController = {
  // GET /internal/audit-log?limit=&cursor=&action=&objectType=&objectId=&actorId= -> { itemList }: this service's own
  // audit entries, newest first (README, Audit log). Identity merges them for the admin.
  async auditLog(req: Request, res: Response) {
    res.json({ itemList: await AuditLogModel.list(parseAuditLogQuery(req.query)) });
  },

  // GET /internal/assets/:id/exists -> { exists: boolean }. An invalid id simply does not exist.
  async assetExists(req: Request<{ id: string }>, res: Response) {
    const exists = UUID.test(req.params.id) && (await AssetModel.findById(req.params.id)) !== null;
    res.json({ exists });
  },

  // GET /internal/assets?ids=<id>,<id> -> { itemList: [{ id, name, ownerId }] }. Unknown (or deleted) ids are left out.
  // Community uses it for reports: whose asset is reported and what it is called.
  async summaries(req: Request, res: Response) {
    const raw = req.query.ids;
    if (typeof raw !== 'string') throw new HttpError(400, '"ids" must be a comma-separated list of ids');
    const ids = [...new Set(raw.split(',').map((id) => id.trim().toLowerCase()).filter(Boolean))];
    if (ids.length > MAX_IDS || ids.some((id) => !UUID.test(id))) {
      throw new HttpError(400, `"ids" must be at most ${MAX_IDS} uuids`);
    }
    res.json({ itemList: ids.length ? await AssetModel.findSummaries(ids) : [] });
  },

  // GET /internal/users/:userId/assets -> { assetIds } (US-8): identity passes them to community before the delete.
  async ownerAssetIds(req: Request<{ userId: string }>, res: Response) {
    if (!UUID.test(req.params.userId)) throw new HttpError(400, '"userId" must be a UUID');
    res.json({ assetIds: await AssetModel.findIdsByOwner(req.params.userId.toLowerCase()) });
  },

  // DELETE /internal/users/:userId/assets -> { assetIds } (US-8, AM user/delete step 6). Identity calls it before it
  // deletes the account and after community deleted the content of these assets: all assets of the user go, then their
  // files and previews in S3 (a failure there is only logged, like in asset/delete).
  async deleteOwnerAssets(req: Request<{ userId: string }>, res: Response) {
    if (!UUID.test(req.params.userId)) throw new HttpError(400, '"userId" must be a UUID');
    const assets = await AssetModel.deleteByOwner(req.params.userId.toLowerCase());
    const keys = assets.flatMap((asset) =>
      asset.previewKey && asset.previewKey !== asset.fileKey ? [asset.fileKey, asset.previewKey] : [asset.fileKey],
    );
    await Promise.all(keys.map((key) => FileStorage.remove(key).catch((error: unknown) => {
      console.error(`Could not delete ${key} from S3`, error);
    })));
    res.json({ assetIds: assets.map((asset) => asset.id) });
  },
};
