import { Router } from 'express';
import { InternalController } from '../controllers/internal.controller';

// Routes for other services only. Caddy does not send /internal from outside, and app.ts puts
// requireInternalKey in front of them.
export const internalRoutes = Router();

internalRoutes.get('/audit-log', InternalController.auditLog);
internalRoutes.get('/reviews/summaries', InternalController.ratingSummaries);
internalRoutes.delete('/assets/:assetId', InternalController.deleteAssetContent);
internalRoutes.delete('/users/:userId', InternalController.deleteUserContent);
