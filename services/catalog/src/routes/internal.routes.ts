import { Router } from 'express';
import { InternalController } from '../controllers/internal.controller';

// Routes for other services only. Caddy does not send /internal from outside, and app.ts puts
// requireInternalKey in front of them.
export const internalRoutes = Router();

internalRoutes.get('/audit-log', InternalController.auditLog);
internalRoutes.get('/assets', InternalController.summaries);
internalRoutes.get('/assets/:id/exists', InternalController.assetExists);
internalRoutes.get('/users/:userId/assets', InternalController.ownerAssetIds);
internalRoutes.delete('/users/:userId/assets', InternalController.deleteOwnerAssets);
