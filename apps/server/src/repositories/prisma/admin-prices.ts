import { Prisma, type PrismaClient } from '@prisma/client';
import { ADMIN_PRICE_PAGE_SIZE, type PriceAudit, type PriceChange, type PriceHistoryQuery, type PriceRevision, type PriceRules } from '@istock/shared';
import type { PriceRevisionStore } from '../../services/admin-pricing.js';

function audit(row: { version: number; actor: bigint | null; createdAt: Date; changes: Prisma.JsonValue }): PriceAudit {
  return { version: row.version, actor: row.actor?.toString() ?? null, at: row.createdAt.toISOString(),
    changes: row.changes as PriceChange[] };
}

export class PrismaAdminPrices implements PriceRevisionStore {
  constructor(private readonly db: PrismaClient) {}

  async latest(): Promise<PriceRevision | null> {
    const row = await this.db.adminPriceRevision.findFirst({ orderBy: { version: 'desc' } });
    return row ? { ...audit(row), rules: row.rules as PriceRules } : null;
  }

  async insert(revision: PriceRevision): Promise<boolean> {
    const result = await this.db.adminPriceRevision.createMany({ skipDuplicates: true, data: {
      version: revision.version, actor: revision.actor === null ? null : BigInt(revision.actor),
      createdAt: new Date(revision.at), rules: revision.rules, changes: revision.changes,
    } });
    return result.count === 1;
  }

  async history({ before, key, from }: PriceHistoryQuery = {}): Promise<PriceAudit[]> {
    const rows = await this.db.adminPriceRevision.findMany({
      where: { version: { gt: 0, lt: before }, createdAt: from ? { gte: new Date(from) } : undefined,
        changes: key ? { array_contains: [{ key }] } : undefined },
      orderBy: { version: 'desc' }, take: ADMIN_PRICE_PAGE_SIZE,
      select: { version: true, actor: true, changes: true, createdAt: true },
    });
    return rows.map((row) => {
      const revision = audit(row);
      return key ? { ...revision, changes: revision.changes.filter((change) => change.key === key) } : revision;
    });
  }
}
