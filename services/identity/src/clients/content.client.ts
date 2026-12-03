import { callService, HttpError } from '@assetstore/shared';
import { env } from '../config/env';

// Deleting a user with many assets (files in S3) or much content takes longer than a usual internal call.
const DELETE_TIMEOUT_MS = 30_000;

// US-8, AM user/delete step 6: asks catalog and community to delete what they keep about a user. Community goes before
// the catalog delete, because it needs the ids of the user's assets to delete their reviews and collection items. If any
// call fails, the admin can simply try again: every step deletes only what is still there, and the asset ids are still
// in catalog until its delete has succeeded. A suspended user cannot publish new assets meanwhile (AM asset/create).
// callService has logged the details of a failure.
export const ContentClient = {
  async deleteUserContent(userId: string): Promise<void> {
    const assetsPath = `/internal/users/${encodeURIComponent(userId)}/assets`;
    const options = { internalKey: env.internalKey, timeoutMs: DELETE_TIMEOUT_MS };
    try {
      const { assetIds } = await callService<{ assetIds: string[] }>(env.catalogUrl, assetsPath, options);
      await callService(env.communityUrl, `/internal/users/${encodeURIComponent(userId)}`, {
        ...options, method: 'DELETE', body: { assetIds },
      });
      await callService(env.catalogUrl, assetsPath, { ...options, method: 'DELETE' });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 502;
      throw new HttpError(status, 'Deleting the content of the user failed; the account was not deleted.');
    }
  },
};
