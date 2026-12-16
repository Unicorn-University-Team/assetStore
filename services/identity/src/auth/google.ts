import { jwtVerify } from "jose";
import { env } from "../config/env";
import { googleKeys } from "./googleKeys";

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

// Checks an ID token from Google Identity Services. null = not a valid token for our client, or an unproven address.
export async function verifyGoogleToken(credential: string): Promise<GoogleIdentity | null> {
  try {
    const { payload } = await jwtVerify(credential, googleKeys.get, {
      algorithms: ["RS256"],
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: env.googleClientId,
      requiredClaims: ["sub", "exp", "email"],
    });
    const { sub, email, email_verified: emailVerified, name } = payload;
    if (!sub || typeof email !== "string" || email.length > 254 || emailVerified !== true) return null;
    return { sub, email: email.trim().toLowerCase(), name: typeof name === "string" ? name : "" };
  } catch {
    return null;
  }
}
