import 'dotenv/config';
import { requiredEnv } from '@assetstore/shared';

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = {
  nodeEnv,
  port: Number(process.env.PORT) || 3001,
  databaseUrl: requiredEnv('DATABASE_URL'),
  // RS256 key pair for access tokens: PEM files encoded with base64 into one line (README, Přihlášení).
  // Empty = the service starts, but login and refresh answer 503.
  jwtPrivateKey: process.env.JWT_PRIVATE_KEY ?? '',
  jwtPublicKey: process.env.JWT_PUBLIC_KEY ?? '',
  // The server runs on HTTPS, so its cookies are sent only over HTTPS; locally it is plain HTTP.
  cookieSecure: nodeEnv === 'production',
  // Shared secret that other services send in X-Internal-Key on /internal routes. Empty = not checked.
  internalKey: process.env.INTERNAL_KEY ?? '',
  // US-8 user/delete asks catalog and community to delete the content of the user.
  catalogUrl: process.env.CATALOG_URL ?? 'http://localhost:3002',
  communityUrl: process.env.COMMUNITY_URL ?? 'http://localhost:3003',
  // Welcome e-mail after registration: the mailer on the VPS (repo assetStore-mailer). Either empty = no e-mail.
  mailerUrl: process.env.MAILER_URL ?? '',
  mailerApiKey: process.env.MAILER_API_KEY ?? '',
  // OAuth client id (type Web) for "Sign in with Google". Public, not a secret. Empty = Google sign-in off.
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
};
