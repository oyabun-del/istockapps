import { Prisma, type Broadcast as BroadcastRow, type PrismaClient, type User as UserRow } from '@prisma/client';
import { PAID_STATUSES, type OrderStatus, type PaymentMethod } from '@istock/shared';
import { allowedSourcesFor } from '../../domain/order-transitions.js';
import { DRAFT_STATUSES } from '../../domain/broadcast-status.js';
import { PROMO_PENDING_STATUSES } from '../../domain/promo.js';
import type {
  Broadcast,
  BroadcastButton,
  BroadcastContent,
  BroadcastPatch,
  BroadcastStatus,
  CodeWaitAttempt,
  Keyboard,
  NewCodeWaitAttempt,
  NewOrder,
  Order,
  OrderPatch,
  User,
} from '../../domain/models.js';
import type {
  BroadcastRepository,
  CodeWaitAttemptRepository,
  OrderEventRepository,
  OrderRepository,
  Repositories,
  UserRepository,
} from '../repositories.js';
import { PrismaPromoCodeRepository, PrismaSettingRepository } from './settings-repositories.js';
import { PrismaStatsRepository } from './stats-repository.js';

function toUser(row: UserRow): User {
  return {
    id: Number(row.id),
    firstName: row.firstName,
    lastName: row.lastName,
    username: row.username,
    photoUrl: row.photoUrl,
  };
}

/** Every order read carries its items, in the order they were added. */
const WITH_ITEMS = { items: { orderBy: { id: 'asc' } } } satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof WITH_ITEMS }>;

/** Unpaid orders a user can have at once is small; this only bounds the lookup. */
const PENDING_LOOKUP_LIMIT = 20;

function toOrder(row: OrderRow): Order {
  return {
    id: row.id,
    paymentOrderId: row.paymentOrderId,
    userId: Number(row.userId),
    items: row.items.map((item) => ({
      appId: item.appId,
      appName: item.appName,
      appIconUrl: item.appIconUrl,
      priceKopecks: item.priceKopecks,
      discountKopecks: item.discountKopecks,
    })),
    subtotalKopecks: row.subtotalKopecks,
    discountKopecks: row.discountKopecks,
    amountKopecks: row.amountKopecks,
    amountStars: row.amountStars ?? undefined,
    // Values are written only through the typed domain layer.
    paymentMethod: row.paymentMethod as PaymentMethod,
    status: row.status as OrderStatus,
    paymentId: row.paymentId,
    paymentUrl: row.paymentUrl,
    paymentSyncedAt: row.paymentSyncedAt,
    nextPaymentSyncAt: row.nextPaymentSyncAt,
    starsInvoiceVersion: row.starsInvoiceVersion,
    starsCheckoutId: row.starsCheckoutId,
    isSandbox: row.isSandbox,
    promoCodeId: row.promoCodeId,
    deliveryRef: row.deliveryRef,
    deliveryExpiresAt: row.deliveryExpiresAt,
    digitalRequest: (row.digitalRequest ?? undefined) as Order['digitalRequest'],
    digitalState: (row.digitalState ?? undefined) as Order['digitalState'],
    digitalRef: row.digitalRef ?? undefined,
    codeReceivedAt: row.codeReceivedAt,
    paidAt: row.paidAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
  };
}

class PrismaUserRepository implements UserRepository {
  constructor(private readonly db: PrismaClient) {}

  async upsert(user: User): Promise<User> {
    const data = {
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      photoUrl: user.photoUrl,
    };
    const row = await this.db.user.upsert({
      where: { id: BigInt(user.id) },
      create: { id: BigInt(user.id), ...data },
      update: data,
    });
    return toUser(row);
  }

  async findById(id: number): Promise<User | null> {
    const row = await this.db.user.findUnique({ where: { id: BigInt(id) } });
    return row ? toUser(row) : null;
  }

  async listRecipients(afterId: number | null, limit: number): Promise<number[]> {
    const rows = await this.db.user.findMany({
      where: { botBlockedAt: null, ...(afterId === null ? {} : { id: { gt: BigInt(afterId) } }) },
      orderBy: { id: 'asc' },
      take: limit,
      select: { id: true },
    });
    return rows.map((row) => Number(row.id));
  }

  async countRecipients(): Promise<number> {
    return this.db.user.count({ where: { botBlockedAt: null } });
  }

  async setBotBlockedAt(id: number, at: Date | null): Promise<void> {
    // updateMany: a user unknown to the database is not an error here.
    await this.db.user.updateMany({ where: { id: BigInt(id) }, data: { botBlockedAt: at } });
  }
}

function orderCreateArgs(order: NewOrder) {
  const { items, ...fields } = order;
  return {
    data: { ...fields, userId: BigInt(order.userId), items: { create: items } },
    include: WITH_ITEMS,
  } satisfies Prisma.OrderCreateArgs;
}

/** Same rule as holdsPromoApps in domain/promo. */
function promoHoldWhere(promoCodeId: number, holdSince: Date): Prisma.OrderWhereInput {
  return {
    promoCodeId,
    OR: [
      { status: { in: [...PAID_STATUSES] } },
      { status: { in: [...PROMO_PENDING_STATUSES] }, createdAt: { gt: holdSince } },
    ],
  };
}

function countPromoApps(db: Prisma.TransactionClient, promoCodeId: number, holdSince: Date): Promise<number> {
  return db.orderItem.count({ where: { order: promoHoldWhere(promoCodeId, holdSince) } });
}

class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly db: PrismaClient) {}

  async reserveStarsCheckout(id: number, checkoutId: string, version: number): Promise<boolean> {
    const result = await this.db.order.updateMany({
      where: { id, starsInvoiceVersion: version, status: 'awaiting_payment', paymentMethod: 'XTR', OR: [
        { starsCheckoutId: null }, { starsCheckoutId: checkoutId },
      ] },
      data: { starsCheckoutId: checkoutId },
    });
    return result.count === 1;
  }

  async replaceStarsInvoice(id: number, version: number, url: string): Promise<Order | null> {
    const changed = await this.db.order.updateMany({
      where: { id, status: 'awaiting_payment', starsInvoiceVersion: version, starsCheckoutId: { not: null } },
      data: { starsCheckoutId: null, starsInvoiceVersion: { increment: 1 }, paymentUrl: url },
    });
    return changed.count ? this.findById(id) : null;
  }

  async refund(id: number, paymentId: string, sandbox: boolean, at: Date): Promise<Order | null> {
    return this.db.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: { id, status: { in: [...allowedSourcesFor('refunded')] }, OR: [{ paymentId }, { paymentId: null }] },
        data: { status: 'refunded', paymentId, isSandbox: sandbox },
      });
      if (!changed.count) return null;
      await tx.orderEvent.create({ data: { orderId: id, type: 'refunded', eventKey: `refund:${id}`, createdAt: at } });
      return toOrder(await tx.order.findUniqueOrThrow({ where: { id }, include: WITH_ITEMS }));
    });
  }

  async create(order: NewOrder): Promise<Order> {
    return toOrder(await this.db.order.create(orderCreateArgs(order)));
  }

  async countPromoApps(promoCodeId: number, holdSince: Date): Promise<number> {
    return countPromoApps(this.db, promoCodeId, holdSince);
  }

  async createWithinPromo(
    order: NewOrder & { promoCodeId: number },
    maxApps: number,
    holdSince: Date,
  ): Promise<Order | null> {
    return this.db.$transaction(async (tx) => {
      // Checkouts with the same code queue on this row lock, so each one sees the orders of the others.
      await tx.$queryRaw`SELECT "id" FROM "PromoCode" WHERE "id" = ${order.promoCodeId} FOR UPDATE`;
      const used = await countPromoApps(tx, order.promoCodeId, holdSince);
      if (used + order.items.length > maxApps) return null;
      return toOrder(await tx.order.create(orderCreateArgs(order)));
    });
  }

  async findById(id: number): Promise<Order | null> {
    const row = await this.db.order.findUnique({ where: { id }, include: WITH_ITEMS });
    return row ? toOrder(row) : null;
  }

  async findByPaymentOrderId(paymentOrderId: string): Promise<Order | null> {
    const row = await this.db.order.findUnique({ where: { paymentOrderId }, include: WITH_ITEMS });
    return row ? toOrder(row) : null;
  }

  async findPendingForApps(userId: number, appIds: readonly string[], createdAfter: Date): Promise<Order | null> {
    // Every item is one of the wanted apps; (orderId, appId) is unique, so equal counts mean the same set.
    const rows = await this.db.order.findMany({
      where: {
        userId: BigInt(userId),
        status: 'awaiting_payment',
        paymentUrl: { not: null },
        createdAt: { gt: createdAfter },
        items: { every: { appId: { in: [...appIds] } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PENDING_LOOKUP_LIMIT,
      include: WITH_ITEMS,
    });
    const row = rows.find((candidate) => candidate.items.length === appIds.length);
    return row ? toOrder(row) : null;
  }

  async listByUser(userId: number, limit: number): Promise<Order[]> {
    const rows = await this.db.order.findMany({
      where: { userId: BigInt(userId) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      include: WITH_ITEMS,
    });
    return rows.map(toOrder);
  }

  async historyPage(userId: number, statuses: readonly OrderStatus[], cursor: number | undefined, limit: number) {
    const owner = { userId: BigInt(userId) };
    const groupCounts = this.db.order.groupBy({ by: ['status'], where: owner, _count: true });
    const [rows, counts] = await this.db.$transaction([
      this.db.order.findMany({
        where: { ...owner, status: { in: [...statuses] }, id: { lt: cursor } },
        orderBy: { id: 'desc' }, take: limit, include: WITH_ITEMS,
      }),
      groupCounts,
    ], { isolationLevel: 'RepeatableRead' });
    return { page: rows.map(toOrder), totals: counts.map((row) => ({ status: row.status as OrderStatus, count: row._count })) };
  }

  async listForPaymentSync(statuses: readonly OrderStatus[], createdAfter: Date, due: Date, limit: number): Promise<Order[]> {
    const rows = await this.db.order.findMany({
      where: {
        status: { in: [...statuses] }, paymentMethod: { not: 'XTR' }, paymentId: { not: null },
        nextPaymentSyncAt: { lte: due }, OR: [{ status: 'awaiting_payment' }, { createdAt: { gt: createdAfter } }],
      },
      orderBy: [{ nextPaymentSyncAt: 'asc' }, { id: 'asc' }],
      take: limit,
      include: WITH_ITEMS,
    });
    return rows.map(toOrder);
  }

  async update(id: number, patch: Omit<OrderPatch, 'status'>): Promise<Order> {
    return toOrder(await this.db.order.update({ where: { id }, data: patch, include: WITH_ITEMS }));
  }

  async markCodeReceived(id: number, at: Date): Promise<Order | null> {
    const result = await this.db.order.updateMany({ where: { id, codeReceivedAt: null }, data: { codeReceivedAt: at } });
    if (result.count === 0) return null;
    return this.findById(id);
  }

  async transition(
    id: number,
    from: readonly OrderStatus[],
    patch: OrderPatch & { status: OrderStatus },
  ): Promise<Order | null> {
    const result = await this.db.order.updateMany({
      where: { id, status: { in: [...from] } },
      data: patch,
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }
}

class PrismaCodeWaitAttemptRepository implements CodeWaitAttemptRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(attempt: NewCodeWaitAttempt): Promise<CodeWaitAttempt> {
    return this.db.codeWaitAttempt.create({ data: attempt });
  }

  async findLatest(orderId: number, groupId: string): Promise<CodeWaitAttempt | null> {
    return this.db.codeWaitAttempt.findFirst({ where: { orderId, groupId }, orderBy: { id: 'desc' } });
  }

  async findByWaitId(orderId: number, waitId: string): Promise<CodeWaitAttempt | null> {
    return this.db.codeWaitAttempt.findFirst({ where: { orderId, waitId } });
  }

  async setWaitId(id: number, waitId: string): Promise<void> {
    await this.db.codeWaitAttempt.update({ where: { id }, data: { waitId } });
  }
}

class PrismaOrderEventRepository implements OrderEventRepository {
  constructor(private readonly db: PrismaClient) {}

  async add(orderId: number, type: string, data?: Record<string, unknown>): Promise<void> {
    await this.db.orderEvent.create({
      data: { orderId, type, data: data ? JSON.stringify(data) : null },
    });
  }

  async addOnce(orderId: number, type: string, key: string, data: Record<string, unknown>): Promise<boolean> {
    const inserted = await this.db.orderEvent.createMany({
      data: [{ orderId, type, eventKey: key, data: JSON.stringify(data) }], skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async has(orderId: number, type: string): Promise<boolean> {
    return (await this.db.orderEvent.count({ where: { orderId, type } })) > 0;
  }
}

function toBroadcast(row: BroadcastRow): Broadcast {
  return {
    id: row.id,
    authorId: Number(row.authorId),
    // Values are written only through the typed domain layer.
    status: row.status as BroadcastStatus,
    content: (row.content as unknown as BroadcastContent | null) ?? null,
    source:
      row.sourceChatId !== null && row.sourceMessageId !== null
        ? { chatId: Number(row.sourceChatId), messageId: row.sourceMessageId }
        : null,
    buttons: row.buttons as unknown as Keyboard<BroadcastButton>,
    progressMessageId: row.progressMessageId,
    cursorUserId: row.cursorUserId === null ? null : Number(row.cursorUserId),
    total: row.total,
    sent: row.sent,
    blocked: row.blocked,
    failed: row.failed,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
  };
}

function toBroadcastData(patch: BroadcastPatch): Prisma.BroadcastUpdateManyMutationInput {
  const { content, source, buttons, cursorUserId, ...fields } = patch;
  return {
    ...fields,
    ...(content === undefined
      ? {}
      : { content: content === null ? Prisma.DbNull : (content as unknown as Prisma.InputJsonValue) }),
    ...(source === undefined
      ? {}
      : { sourceChatId: source ? BigInt(source.chatId) : null, sourceMessageId: source?.messageId ?? null }),
    ...(buttons === undefined ? {} : { buttons: buttons as unknown as Prisma.InputJsonValue }),
    ...(cursorUserId === undefined ? {} : { cursorUserId: cursorUserId === null ? null : BigInt(cursorUserId) }),
  };
}

class PrismaBroadcastRepository implements BroadcastRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(authorId: number): Promise<Broadcast> {
    return toBroadcast(await this.db.broadcast.create({ data: { authorId: BigInt(authorId), status: 'awaiting_content' } }));
  }

  async findById(id: number): Promise<Broadcast | null> {
    const row = await this.db.broadcast.findUnique({ where: { id } });
    return row ? toBroadcast(row) : null;
  }

  async findOpenDraft(authorId: number): Promise<Broadcast | null> {
    const row = await this.db.broadcast.findFirst({
      where: { authorId: BigInt(authorId), status: { in: [...DRAFT_STATUSES] } },
      orderBy: { id: 'desc' },
    });
    return row ? toBroadcast(row) : null;
  }

  async listByStatus(status: BroadcastStatus): Promise<Broadcast[]> {
    const rows = await this.db.broadcast.findMany({ where: { status }, orderBy: { id: 'asc' } });
    return rows.map(toBroadcast);
  }

  async update(id: number, patch: Omit<BroadcastPatch, 'status'>): Promise<Broadcast> {
    return toBroadcast(await this.db.broadcast.update({ where: { id }, data: toBroadcastData(patch) }));
  }

  async transition(
    id: number,
    from: readonly BroadcastStatus[],
    patch: BroadcastPatch & { status: BroadcastStatus },
  ): Promise<Broadcast | null> {
    const result = await this.db.broadcast.updateMany({
      where: { id, status: { in: [...from] } },
      data: toBroadcastData(patch),
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }
}

export function createPrismaRepositories(db: PrismaClient): Repositories {
  return {
    users: new PrismaUserRepository(db),
    orders: new PrismaOrderRepository(db),
    orderEvents: new PrismaOrderEventRepository(db),
    codeWaits: new PrismaCodeWaitAttemptRepository(db),
    broadcasts: new PrismaBroadcastRepository(db),
    settings: new PrismaSettingRepository(db),
    promoCodes: new PrismaPromoCodeRepository(db),
    stats: new PrismaStatsRepository(db),
  };
}
