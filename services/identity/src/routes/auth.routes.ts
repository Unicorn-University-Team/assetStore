import { Router } from "express";
import { AuthController } from "../controllers/auth.controller";
import { requireAuth } from "@assetstore/shared";
import { loadPublicKey } from "../auth/jwt";

export const router = Router();

router.post("/register", AuthController.register);
router.post("/login", AuthController.login);
router.get("/config", AuthController.config);
router.post("/google", AuthController.google);
router.post("/verify-email", AuthController.verifyEmail);
router.post("/resend-verification", AuthController.resendVerification);
router.get("/me", AuthController.noSession, requireAuth(loadPublicKey), AuthController.me);
router.post("/refresh", AuthController.refresh);
router.post("/logout", AuthController.logout);
