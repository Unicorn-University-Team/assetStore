import { createHash, randomBytes } from "node:crypto";
import { MailerClient } from "../clients/mailer.client";
import { env } from "../config/env";
import { EmailTokenModel } from "../models/email-token.model";

export const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const RESEND_AFTER_MS = 60 * 1000;

// Without the mailer the link would never arrive, so then nobody is asked to verify.
export const verificationEnabled = () => Boolean(env.mailerUrl && env.mailerApiKey);

export const hashEmailToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function sendVerification(user: { id: string; email: string; username: string }) {
  const token = randomBytes(32).toString("base64url");
  const stored = await EmailTokenModel.replace(user.id, hashEmailToken(token), new Date(Date.now() + TOKEN_LIFETIME_MS));
  // Not awaited: the request must not wait for the mailer.
  void MailerClient.verification(user, { id: stored.id, token });
}
