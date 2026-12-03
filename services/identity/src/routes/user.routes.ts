import { Router } from "express";
import { requireAuth, requireRole } from "@assetstore/shared";
import { loadPublicKey } from "../auth/jwt";
import { UserController } from "../controllers/user.controller";

// AM user/list, user/get and user/delete (US-8): admins only (Authorities).
export const userRoutes = Router();

userRoutes.use(requireAuth(loadPublicKey), requireRole("ADMIN"));
userRoutes.get("/", UserController.list);
userRoutes.get("/:id", UserController.get);
userRoutes.delete("/:id", UserController.remove);
