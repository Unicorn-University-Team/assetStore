import 'dotenv/config';
import { requiredEnv } from '@assetstore/shared';

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT) || 3004,
  databaseUrl: requiredEnv('DATABASE_URL'),
  // identity knows the e-mail addresses (GET /internal/contacts).
  identityUrl: process.env.IDENTITY_URL || 'http://localhost:3001',
  // Shared secret: checked on our /internal routes and sent on calls to identity.
  internalKey: process.env.INTERNAL_KEY ?? '',
  // SMTP server as a URL (nodemailer). Empty = e-mails are printed to the log instead of being sent.
  smtpUrl: process.env.SMTP_URL ?? '',
  mailFrom: process.env.MAIL_FROM || 'Asset Store <support@fellor-horo.org>',
  // Links in the e-mails point here.
  siteUrl: (process.env.SITE_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  // How often the worker looks for work, in milliseconds.
  pollMs: Number(process.env.NOTIFIER_POLL_MS) || 5000,
};
