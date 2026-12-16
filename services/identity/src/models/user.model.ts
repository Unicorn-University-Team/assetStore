import { prisma } from "../db/prisma";
import { AuditLogModel } from "./audit-log.model";
import type { Status } from "../generated/prisma/client";

// AM userAccount limit maxConfirmedViolations: the account is suspended at this count.
export const MAX_CONFIRMED_VIOLATIONS = 5;

// What user/list, user/get, user/addViolation and auth/getCurrentUser return (AM userAccount without the password).
const ACCOUNT = {
  id: true,
  username: true,
  email: true,
  role: true,
  status: true,
  confirmedViolations: true,
  suspendedAt: true,
  createdAt: true,
} as const;

export const UserModel = {
  async findById(userId: string) {
    return await prisma.user.findUnique({
      where: { id: userId },
    });
  },

  // Ignores case: "Tester" and "tester" are the same name (unique index on lower(username) in the migration).
  async findByUsername(username: string) {
    return await prisma.user.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });
  },

  async findByEmail(email: string) {
    return await prisma.user.findUnique({
      where: { email: email },
    });
  },

  async create(data: {
    username: string;
    email: string;
    passwordHash: string;
    emailVerificationRequired: boolean;
  }) {
    return prisma.user.create({
      data: {
        username: data.username,
        email: data.email,
        passwordHash: data.passwordHash,
        emailVerificationRequired: data.emailVerificationRequired,
      },
    });
  },

  async findByGoogleSub(googleSub: string) {
    return await prisma.user.findUnique({ where: { googleSub } });
  },

  // A new account from Google: the address is already proven and there is no password.
  async createWithGoogle(data: { username: string; email: string; googleSub: string }) {
    return prisma.user.create({ data: { ...data, emailVerifiedAt: new Date() } });
  },

  // Connects Google to the account with the same address. If the address was never proven, somebody else may have
  // registered it: then the password and every session are dropped, so only the Google owner can get in.
  async linkGoogle(user: { id: string; emailVerifiedAt: Date | null }, googleSub: string) {
    const unproven = user.emailVerifiedAt === null;
    return prisma.$transaction(async (tx) => {
      if (unproven) {
        await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.emailToken.deleteMany({ where: { userId: user.id } });
      }
      return tx.user.update({
        where: { id: user.id },
        data: { googleSub, ...(unproven ? { passwordHash: null, emailVerifiedAt: new Date() } : {}) },
      });
    });
  },

  // Usernames for other services (GET /internal/users).
  async findUsernames(ids: string[]) {
    return await prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, username: true, status: true },
    });
  },

  // E-mail contacts for e-mails about reports (GET /internal/contacts): these users, or every admin.
  async findContacts(filter: { ids: string[] } | { role: "ADMIN" }) {
    return await prisma.user.findMany({
      where: "ids" in filter ? { id: { in: filter.ids } } : { role: filter.role },
      select: { id: true, username: true, email: true },
      orderBy: { createdAt: "asc" },
    });
  },

  async findPublicById(resLocalUserId: string) {
    return await prisma.user.findUnique({
      where: { id: resLocalUserId },
      select: {
        id: true,
        username: true,
        email: true,
        role: true,
        status: true,
        confirmedViolations: true,
        suspendedAt: true,
      },
    });
  },

  // AM user/get.
  async findAccount(id: string) {
    return prisma.user.findUnique({ where: { id }, select: ACCOUNT });
  },

  // AM user/list: a page of accounts, optionally only one status (suspended = US-8 list), newest suspension first
  // for suspended accounts, otherwise newest account first.
  async findPage(filter: { status: Status | null; pageIndex: number; pageSize: number }) {
    const where = filter.status ? { status: filter.status } : {};
    const [items, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        select: ACCOUNT,
        orderBy: filter.status === "SUSPENDED" ? [{ suspendedAt: "desc" }, { createdAt: "desc" }] : [{ createdAt: "desc" }],
        skip: filter.pageIndex * filter.pageSize,
        take: filter.pageSize,
      }),
      prisma.user.count({ where }),
    ]);
    return { items, total };
  },

  // AM user/addViolation (US-6): +1 confirmed violation for this accepted report. The same report again changes
  // nothing. At the 5th violation the account is suspended and every session is revoked (access tokens still live up
  // to 15 minutes). null = no such account.
  async addViolation(id: string, reportId: string) {
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) return null;
      const { count } = await tx.violation.createMany({ data: [{ reportId, userId: id }], skipDuplicates: true });
      if (count > 0) {
        const updated = await tx.user.update({
          where: { id },
          data: { confirmedViolations: { increment: 1 } },
          select: { confirmedViolations: true, status: true },
        });
        if (updated.confirmedViolations >= MAX_CONFIRMED_VIOLATIONS && updated.status === "ACTIVE") {
          await tx.user.update({ where: { id }, data: { status: "SUSPENDED", suspendedAt: new Date() } });
          await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        }
      }
      return tx.user.findUniqueOrThrow({ where: { id }, select: ACCOUNT });
    });
  },

  // AM user/removeViolation (US-6): takes back the violation of this report when report/accept could not save its
  // decision. A suspension caused by it is lifted (the revoked sessions stay revoked; the user signs in again).
  // false = no such account; a report that was never counted changes nothing.
  async removeViolation(id: string, reportId: string): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) return false;
      const { count } = await tx.violation.deleteMany({ where: { reportId, userId: id } });
      if (count === 0) return true;
      const updated = await tx.user.update({
        where: { id },
        data: { confirmedViolations: { decrement: 1 } },
        select: { confirmedViolations: true, status: true },
      });
      if (updated.status === "SUSPENDED" && updated.confirmedViolations < MAX_CONFIRMED_VIOLATIONS) {
        await tx.user.update({ where: { id }, data: { status: "ACTIVE", suspendedAt: null } });
      }
      return true;
    });
  },

  // AM user/delete step 5 (US-8): deletes the account and writes userDeleted (ids only) in one transaction; sessions
  // and violations go with the account (onDelete: Cascade). Eligibility is checked again here, so an account
  // reactivated or no longer meeting the violation threshold is left alone: false = nothing was deleted.
  async delete(id: string, adminId: string): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.user.deleteMany({
        where: { id, role: "USER", status: "SUSPENDED", confirmedViolations: { gte: MAX_CONFIRMED_VIOLATIONS } },
      });
      if (count === 0) return false;
      await AuditLogModel.create(tx, { action: "userDeleted", objectType: "user", objectId: id, actorId: adminId });
      return true;
    });
  },
};
