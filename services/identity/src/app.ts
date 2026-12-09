import { errorHandler, notFound, requireInternalKey } from "@assetstore/shared";
import express from "express";
import { prisma } from "./db/prisma";
import { auditLogRoutes } from "./routes/audit-log.routes";
import { router } from "./routes/auth.routes";
import { internalRoutes } from "./routes/internal.routes";
import { userRoutes } from "./routes/user.routes";
import { env } from "./config/env";
import cookieParser from "cookie-parser";

export const app = express();

app.use(express.json());
app.use(cookieParser());

// Docker healthcheck and Caddy (/api/health/identity) use this; it is not part of the public API.
app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ service: "identity", status: "ok", database: "ok" });
  } catch (error) {
    console.error(error);
    res
      .status(503)
      .json({ service: "identity", status: "error", database: "error" });
  }
});

// Public routes of this service (Caddy sends them here, see deploy/Caddyfile):
//   /api/auth/...   registration, login, logout, current user
//   /api/users/...  user list and deletion (admin)
//   /api/audit-log  audit log of all services (admin)
app.use("/api/auth", router);
app.use("/api/users", userRoutes);
app.use("/api/audit-log", auditLogRoutes);
// For other services only (README, Komunikace mezi službami).
app.use("/internal", requireInternalKey(env.internalKey), internalRoutes);
app.use(notFound);
app.use(errorHandler);
