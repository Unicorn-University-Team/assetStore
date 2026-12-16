import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";

// Google's public keys for ID tokens, fetched and cached by jose. Tests replace them with their own.
export const googleKeys: { get: JWTVerifyGetKey } = {
  get: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
};
