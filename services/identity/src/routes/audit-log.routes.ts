import { Router } from "express";
import { requireAuth, requireRole } from "@assetstore/shared";
import { loadPublicKey } from "../auth/jwt";
import { AuditLogController } from "../controllers/audit-log.controller";

// /api/audit-log: the admin reads the audit log of all services (README, Audit log).
export const auditLogRoutes = Router();

auditLogRoutes.use(requireAuth(loadPublicKey), requireRole("ADMIN"));
auditLogRoutes.get("/", AuditLogController.list);
