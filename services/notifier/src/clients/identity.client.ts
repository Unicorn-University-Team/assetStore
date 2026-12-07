import { callService } from '@assetstore/shared';
import { env } from '../config/env';

export interface Contact {
  id: string;
  username: string;
  email: string;
}

// Questions notifier asks identity. E-mail addresses live only there, so we ask right before making the e-mails.
// A failure throws (callService: 503/502) and the worker tries the event again later.
export const IdentityClient = {
  // Contacts of these users; deleted users are left out.
  async contacts(ids: string[]): Promise<Contact[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const { itemList } = await callService<{ itemList: Contact[] }>(
      env.identityUrl,
      `/internal/contacts?ids=${unique.join(',')}`,
      { internalKey: env.internalKey },
    );
    return itemList;
  },

  // Contacts of every admin.
  async admins(): Promise<Contact[]> {
    const { itemList } = await callService<{ itemList: Contact[] }>(env.identityUrl, '/internal/contacts?role=ADMIN', {
      internalKey: env.internalKey,
    });
    return itemList;
  },
};
