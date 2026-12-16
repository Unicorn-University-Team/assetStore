import type { NextFunction, Request, Response } from "express";
import { UserModel } from "../models/user.model";
import { SessionModel } from "../models/session.model";
import { Prisma } from "../generated/prisma/client";
import * as argon2 from "argon2";
import { randomInt } from "node:crypto";
import { hashRefreshToken, generateRefreshToken } from "../auth/refreshToken";
import { signAccessToken } from "../auth/jwt";
import { env } from "../config/env";
import { verifyGoogleToken, type GoogleIdentity } from "../auth/google";
import { MailerClient } from "../clients/mailer.client";
import { EmailTokenModel } from "../models/email-token.model";
import {
  hashEmailToken,
  RESEND_AFTER_MS,
  sendVerification,
  verificationEnabled,
} from "../auth/emailVerification";

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidUsername(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 50
  );
}
function isValidEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    emailRegex.test(value.trim()) &&
    value.trim().length > 0 &&
    value.trim().length <= 254
  );
}
function isValidRegistrationPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 8;
}
function isValidLoginPassword(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
// A free username made from the Google name (the e-mail address is private, so it is not used).
async function freeUsername(name: string) {
  const base = name.replace(/\s+/g, " ").trim().slice(0, 45) || "user";
  let username = base;
  while (await UserModel.findByUsername(username)) {
    username = `${base.slice(0, 45)}-${randomInt(1000, 10000)}`;
  }
  return username;
}

// The account of this Google user: already connected, connected now by the address, or new. null = the address
// belongs to an account that is connected to a different Google account.
async function googleAccount(google: GoogleIdentity) {
  const connected = await UserModel.findByGoogleSub(google.sub);
  if (connected) return connected;

  const sameEmail = await UserModel.findByEmail(google.email);
  if (sameEmail) {
    if (sameEmail.googleSub) return null;
    return UserModel.linkGoogle(sameEmail, google.sub);
  }

  const created = await UserModel.createWithGoogle({
    username: await freeUsername(google.name),
    email: google.email,
    googleSub: google.sub,
  });
  void MailerClient.welcome(created);
  return created;
}

// Every successful login, by password or by Google: a new session and its two cookies.
async function startSession(res: Response, user: { id: string; role: "USER" | "ADMIN" }) {
  const refreshToken = generateRefreshToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);

  const refreshTokenLifetimeMs = 30 * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + refreshTokenLifetimeMs);

  const session = await SessionModel.create({
    userId: user.id,
    refreshTokenHash,
    expiresAt,
  });

  const token = await signAccessToken(user.id, user.role, session.expiresAt);

  return res
    .cookie("access_token", token, {
      httpOnly: true,
      secure: env.cookieSecure,
      sameSite: "lax",
      maxAge: 15 * 60 * 1000,
    })
    .cookie("refresh_token", refreshToken, {
      httpOnly: true,
      secure: env.cookieSecure,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    })
    .status(200)
    .json({ message: "Login successful." });
}

export const AuthController = {
  async register(req: Request, res: Response) {
    const rawUsername = req.body.username;
    const rawEmail = req.body.email;
    const password = req.body.password;

    if (!isValidUsername(rawUsername)) {
      return res.status(400).json({ error: "Invalid username." });
    }
    const username = rawUsername.trim();

    if (!isValidEmail(rawEmail)) {
      return res.status(400).json({ error: "Invalid email." });
    }
    const email = rawEmail.trim().toLowerCase();

    if (!isValidRegistrationPassword(password)) {
      return res.status(400).json({ error: "Invalid password format." });
    }

    const existingUser = await UserModel.findByUsername(username);
    if (existingUser !== null) {
      return res.status(409).json({ error: "This username already exists." });
    }

    const existingEmail = await UserModel.findByEmail(email);
    if (existingEmail !== null) {
      return res.status(409).json({ error: "This email already exists" });
    }

    const passwordHash = await argon2.hash(password);

    try {
      const verificationRequired = verificationEnabled();
      const createdUser = await UserModel.create({
        username: username,
        email: email,
        passwordHash: passwordHash,
        emailVerificationRequired: verificationRequired,
      });
      // The welcome e-mail follows the verification. Not awaited: it must not slow down or fail the registration.
      if (verificationRequired) await sendVerification(createdUser);
      else void MailerClient.welcome(createdUser);
      return res.status(201).json({
        id: createdUser.id,
        username: createdUser.username,
        email: createdUser.email,
        verificationRequired,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return res
          .status(409)
          .json({ error: "Username or email already exists." });
      }
      throw error;
    }
  },

  async login(req: Request, res: Response) {
    const rawEmail = req.body.email;
    const password = req.body.password;

    if (!isValidEmail(rawEmail)) {
      return res.status(400).json({ error: "Invalid email." });
    }

    if (!isValidLoginPassword(password)) {
      return res.status(400).json({ error: "Invalid password format." });
    }

    const email = rawEmail.trim().toLowerCase();

    const user = await UserModel.findByEmail(email);
    if (user === null) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const isPasswordCorrect =
      user.passwordHash !== null && (await argon2.verify(user.passwordHash, password));
    if (!isPasswordCorrect) {
      return res.status(401).json({
        error: "Invalid email or password.",
      });
    }

    if (user.status === "SUSPENDED") {
      return res.status(403).json({ error: "Account is suspended." });
    }

    // Only after the password was right, so it does not tell strangers that the account exists.
    if (user.emailVerificationRequired && !user.emailVerifiedAt) {
      return res.status(403).json({
        error: "Confirm your e-mail address first.",
        code: "emailNotVerified",
      });
    }

    return startSession(res, user);
  },

  // What the login page needs to know.
  config(_req: Request, res: Response) {
    return res.status(200).json({ googleClientId: env.googleClientId });
  },

  // AM auth/loginWithGoogle: registers on the first visit.
  async google(req: Request, res: Response) {
    if (!env.googleClientId) {
      return res.status(503).json({ error: "Google sign-in is not configured." });
    }

    const credential = req.body?.credential;
    const identity =
      typeof credential === "string" && credential.length > 0 ? await verifyGoogleToken(credential) : null;
    if (identity === null) {
      return res.status(401).json({ error: "Google sign-in failed." });
    }

    let user;
    try {
      user = await googleAccount(identity);
    } catch (error) {
      // Two first logins at the same moment: the second one just tries again.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return res.status(409).json({ error: "Please try again." });
      }
      throw error;
    }
    if (user === null) {
      return res.status(409).json({ error: "This e-mail is connected to a different Google account." });
    }
    if (user.status === "SUSPENDED") {
      return res.status(403).json({ error: "Account is suspended." });
    }

    return startSession(res, user);
  },

  // AM auth/verifyEmail.
  async verifyEmail(req: Request, res: Response) {
    const token = req.body?.token;
    const userId =
      typeof token === "string" && token.length > 0 && token.length <= 100
        ? await EmailTokenModel.consume(hashEmailToken(token), new Date())
        : null;
    if (userId === null) {
      return res.status(400).json({ error: "This link is invalid or has expired." });
    }

    const user = await UserModel.findById(userId);
    if (user) void MailerClient.welcome(user);
    return res.status(200).json({ message: "E-mail verified." });
  },

  // AM auth/resendVerification. The answer is always the same, so it does not tell whether the account exists.
  async resendVerification(req: Request, res: Response) {
    const rawEmail = req.body?.email;
    if (!isValidEmail(rawEmail)) {
      return res.status(400).json({ error: "Invalid email." });
    }

    const user = await UserModel.findByEmail(rawEmail.trim().toLowerCase());
    if (user && user.emailVerificationRequired && !user.emailVerifiedAt && verificationEnabled()) {
      const last = await EmailTokenModel.findLatest(user.id);
      if (!last || Date.now() - last.createdAt.getTime() >= RESEND_AFTER_MS) {
        await sendVerification(user);
      }
    }
    return res.status(202).json({ message: "If the account needs it, a new link is on its way." });
  },

  // A visitor without any session cookie is simply not logged in: 200 { user: null } instead of 401, so the
  // frontend does not try a refresh and the browser console stays free of errors. With a cookie, requireAuth decides.
  noSession(req: Request, res: Response, next: NextFunction) {
    if (!req.cookies?.access_token && !req.cookies?.refresh_token) {
      return res.status(200).json({ user: null });
    }
    next();
  },

  async me(req: Request, res: Response) {
    const user = await UserModel.findPublicById(res.locals.userId);

    if (user === null) {
      return res.status(401).json({ error: "User no longer exists." });
    }

    return res.status(200).json({ user });
  },

  async refresh(req: Request, res: Response) {
    const refreshToken = req.cookies?.refresh_token;
    if (typeof refreshToken !== "string" || refreshToken.length === 0) {
      return res.status(401).json({ error: "Refresh token is required." });
    }
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const session = await SessionModel.findByRefreshTokenHash(refreshTokenHash);
    if (!session) {
      return res.status(401).json({ error: "Invalid refresh token." });
    }

    if (
      session.expiresAt.getTime() <= Date.now() ||
      session.revokedAt !== null
    ) {
      return res.status(401).json({ error: "Unable to refresh the token." });
    }

    const user = await UserModel.findById(session.userId);

    if (!user) {
      return res.status(401).json({ error: "Invalid user." });
    }

    if (user.status !== "ACTIVE") {
      return res.status(401).json({ error: "Unable to refresh the token." });
    }

    const newRefreshToken = generateRefreshToken();
    const newRefreshTokenHash = hashRefreshToken(newRefreshToken);
    const newAccessToken = await signAccessToken(
      user.id,
      user.role,
      session.expiresAt,
    );

    const result = await SessionModel.updateRefreshTokenHash({
      sessionId: session.id,
      refreshTokenHash: refreshTokenHash,
      newRefreshTokenHash: newRefreshTokenHash,
    });

    if (result.count !== 1) {
      return res.status(401).json({ error: "Unable to refresh the token." });
    }

    return res
      .cookie("access_token", newAccessToken, {
        httpOnly: true,
        secure: env.cookieSecure,
        sameSite: "lax",
        maxAge: 15 * 60 * 1000,
      })
      .cookie("refresh_token", newRefreshToken, {
        httpOnly: true,
        secure: env.cookieSecure,
        sameSite: "lax",
        maxAge: session.expiresAt.getTime() - Date.now(),
      })
      .status(200)
      .json({ message: "Token refreshed successfully." });
  },

  async logout(req: Request, res: Response) {
    const refreshToken = req.cookies?.refresh_token;

    if (typeof refreshToken === "string" && refreshToken.length > 0) {
      const refreshTokenHash = hashRefreshToken(refreshToken);

      await SessionModel.revokeByRefreshTokenHash(refreshTokenHash);
    }

    return res
      .clearCookie("access_token", {
        httpOnly: true,
        secure: env.cookieSecure,
        sameSite: "lax",
        path: "/",
      })
      .clearCookie("refresh_token", {
        httpOnly: true,
        secure: env.cookieSecure,
        sameSite: "lax",
        path: "/",
      })
      .status(200)
      .json({ message: "Logout successful." });
  },
};
