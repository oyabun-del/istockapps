import type { PrismaClient } from '@prisma/client';
import type { AdminGrant, AdminGrantStore } from '../../services/admin-access.js';

export class PrismaAdminGrants implements AdminGrantStore {
  constructor(private readonly db: PrismaClient) {}

  async create(grant: AdminGrant): Promise<void> {
    await this.db.adminGrant.create({ data: grant });
  }

  async consume(tokenHash: string, now: Date): Promise<bigint | null> {
    return this.db.$transaction(async (tx) => {
      const where = { tokenHash, kind: 'link', expiresAt: { gt: now } };
      const grant = await tx.adminGrant.findFirst({ where, select: { adminId: true } });
      if (!grant) return null;
      const deleted = await tx.adminGrant.deleteMany({ where });
      return deleted.count === 1 ? grant.adminId : null;
    });
  }

  async findSession(tokenHash: string, now: Date): Promise<bigint | null> {
    const grant = await this.db.adminGrant.findFirst({
      where: { tokenHash, kind: 'session', expiresAt: { gt: now } }, select: { adminId: true },
    });
    return grant?.adminId ?? null;
  }

  async revoke(tokenHash: string): Promise<void> {
    await this.db.adminGrant.deleteMany({ where: { tokenHash, kind: 'session' } });
  }

  async purge(now: Date): Promise<void> {
    await this.db.adminGrant.deleteMany({ where: { expiresAt: { lte: now } } });
  }
}
