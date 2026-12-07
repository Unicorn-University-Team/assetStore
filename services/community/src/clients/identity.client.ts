import { callService, HttpError } from '@assetstore/shared';
import { env } from '../config/env';

export interface Contact {
  id: string;
  username: string;
  email: string;
}

// Questions community asks the identity service. Its database is not ours, so we ask over HTTP.
export const IdentityClient = {
  // Username by user id. Names are only for display: when identity is down or fails, the map is empty
  // (callService has logged why) and the names are null.
  async usernames(ids: (string | null)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => id !== null))];
    if (unique.length === 0) return new Map();
    try {
      const { itemList } = await callService<{ itemList: { id: string; username: string }[] }>(
        env.identityUrl,
        `/internal/users?ids=${unique.join(',')}`,
        { internalKey: env.internalKey },
      );
      return new Map(itemList.map((user) => [user.id, user.username]));
    } catch {
      return new Map();
    }
  },

  // Account status of one user: 'ACTIVE', 'SUSPENDED', or null when identity does not know the user. Unlike the
  // names this decides whether an action is allowed, so a failure is not hidden: callService throws 503/502.
  async status(userId: string): Promise<string | null> {
    const { itemList } = await callService<{ itemList: { id: string; status: string }[] }>(
      env.identityUrl,
      `/internal/users?ids=${encodeURIComponent(userId)}`,
      { internalKey: env.internalKey },
    );
    // identity answers with ids in lower case.
    return itemList.find((user) => user.id === userId.toLowerCase())?.status ?? null;
  },

  // E-mail contacts for the mailer (GET /internal/contacts); deleted users are left out. Throws when identity fails.
  async contacts(ids: string[]): Promise<Contact[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const { itemList } = await callService<{ itemList: Contact[] }>(
      env.identityUrl,
      `/internal/contacts?ids=${unique.map(encodeURIComponent).join(',')}`,
      { internalKey: env.internalKey },
    );
    return itemList;
  },

  // E-mail contacts of every admin.
  async admins(): Promise<Contact[]> {
    const { itemList } = await callService<{ itemList: Contact[] }>(env.identityUrl, '/internal/contacts?role=ADMIN', {
      internalKey: env.internalKey,
    });
    return itemList;
  },

  // AM user/addViolation (US-6): +1 confirmed violation of the owner for this report (a report counts only once);
  // at the fifth the account is suspended. -> the owner's status and number of confirmed violations.
  // A failure is the error of report/accept (AM identityCallFailed).
  async addViolation(userId: string, reportId: string): Promise<{ status: string; confirmedViolations: number }> {
    try {
      const account = await callService<{ status: string; confirmedViolations: number }>(
        env.identityUrl,
        `/internal/users/${encodeURIComponent(userId)}/violations`,
        { internalKey: env.internalKey, method: 'POST', body: { reportId } },
      );
      return { status: account.status, confirmedViolations: account.confirmedViolations };
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 502;
      throw new HttpError(status, 'Adding the violation to the owner of the asset failed');
    }
  },

  // AM user/removeViolation (US-6): takes the violation of this report back when report/accept could not finish.
  // Best effort: a failure is only logged (callService logs the details).
  async removeViolation(userId: string, reportId: string): Promise<void> {
    await callService(
      env.identityUrl,
      `/internal/users/${encodeURIComponent(userId)}/violations/${encodeURIComponent(reportId)}/remove`,
      { internalKey: env.internalKey, method: 'POST' },
    ).catch(() => console.error(`Could not take back the violation of report ${reportId} from user ${userId}`));
  },
};
