import { sendMailerEvent } from '@assetstore/shared';
import { env } from '../config/env';

// Welcome e-mail after a registration, sent by the mailer (separate service on the VPS, repo assetStore-mailer).
// Not awaited by the caller and never throws: the registration must not fail or wait because of an e-mail.
// Empty MAILER_URL or MAILER_API_KEY = e-mails off.
export const MailerClient = {
  welcome(user: { id: string; username: string; email: string }): Promise<void> {
    return sendMailerEvent({
      url: env.mailerUrl,
      apiKey: env.mailerApiKey,
      label: `userRegistered of user ${user.id}`,
      body: () => ({
        type: 'userRegistered',
        user: { id: user.id },
        recipients: [{ userId: user.id, email: user.email, username: user.username, role: 'user' }],
      }),
    });
  },

  // The link with the token that proves the address (docs/auth).
  verification(
    user: { id: string; username: string; email: string },
    verification: { id: string; token: string },
  ): Promise<void> {
    return sendMailerEvent({
      url: env.mailerUrl,
      apiKey: env.mailerApiKey,
      label: `emailVerification of user ${user.id}`,
      body: () => ({
        type: 'emailVerification',
        verification,
        recipients: [{ userId: user.id, email: user.email, username: user.username, role: 'user' }],
      }),
    });
  },
};
