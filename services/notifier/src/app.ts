import { errorHandler, notFound, requireInternalKey } from '@assetstore/shared';
import express from 'express';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { internalRoutes } from './routes/internal.routes';

export const app = express();

app.use(express.json());

// Docker healthcheck and Caddy (/api/health/notifier, public) use this. mailer: smtp = e-mails are sent,
// log = SMTP_URL is empty and they only go to the log. No numbers about e-mails: the route is public.
app.get('/health', async (_req, res) => {
  const mailer = env.smtpUrl ? 'smtp' : 'log';
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ service: 'notifier', status: 'ok', database: 'ok', mailer });
  } catch (error) {
    console.error(error);
    res.status(503).json({ service: 'notifier', status: 'error', database: 'error', mailer });
  }
});

// No public /api routes: only other services talk to notifier.
app.use('/internal', requireInternalKey(env.internalKey), internalRoutes);

app.use(notFound);
app.use(errorHandler);
