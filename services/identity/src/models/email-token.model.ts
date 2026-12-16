import { prisma } from "../db/prisma";

export const EmailTokenModel = {
  async findLatest(userId: string) {
    return prisma.emailToken.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  },

  // A new link makes the older ones useless.
  async replace(userId: string, tokenHash: string, expiresAt: Date) {
    const [, created] = await prisma.$transaction([
      prisma.emailToken.deleteMany({ where: { userId } }),
      prisma.emailToken.create({ data: { userId, tokenHash, expiresAt } }),
    ]);
    return created;
  },

  // Verifies the account of a valid token. The token is deleted, so it works only once. false = unknown or expired.
  async consume(tokenHash: string, now: Date): Promise<string | null> {
    return prisma.$transaction(async (tx) => {
      const token = await tx.emailToken.findUnique({ where: { tokenHash } });
      if (!token || token.expiresAt.getTime() <= now.getTime()) return null;
      const { count } = await tx.emailToken.deleteMany({ where: { id: token.id } });
      if (count !== 1) return null;
      await tx.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: now } });
      return token.userId;
    });
  },
};
