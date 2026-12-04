import type { OrderStatus } from '@istock/shared';
import { allowedSourcesFor } from '../../domain/order-transitions.js';
import { DRAFT_STATUSES } from '../../domain/broadcast-status.js';
import { holdsPromoApps } from '../../domain/promo.js';
import type {
  Broadcast,
  BroadcastPatch,
  BroadcastStatus,
  CodeWaitAttempt,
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
import { MemoryPromoCodeRepository, MemorySettingRepository, MemoryStatsRepository } from './settings-repositories.js';

type Now = () => Date;

/** In-memory repositories for tests and quick local experiments. */
class MemoryUserRepository implements UserRepository {
  private readonly users = new Map<number, User>();
  private readonly blockedAt = new Map<number, Date>();
  private readonly createdAt = new Map<number, Date>();

  constructor(private readonly now: Now) {}

  async upsert(user: User): Promise<User> {
    this.users.set(user.id, { ...user });
    if (!this.createdAt.has(user.id)) this.createdAt.set(user.id, this.now());
    return { ...user };
  }

  /** When each user first appeared, for the stats. */
  creationDates(): Date[] {
    return [...this.createdAt.values()];
  }

  async findById(id: number): Promise<User | null> {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async listRecipients(afterId: number | null, limit: number): Promise<number[]> {
    return this.recipientIds()
      .filter((id) => afterId === null || id > afterId)
      .slice(0, limit);
  }

  async countRecipients(): Promise<number> {
    return this.recipientIds().length;
  }

  async setBotBlockedAt(id: number, at: Date | null): Promise<void> {
    if (at) this.blockedAt.set(id, at);
    else this.blockedAt.delete(id);
  }

  private recipientIds(): number[] {
    return [...this.users.keys()].filter((id) => !this.blockedAt.has(id)).sort((a, b) => a - b);
  }
}

/** Callers get their own copy, items included, like rows read from the database. */
function copyOrder(order: Order): Order {
  return { ...order, items: order.items.map((item) => ({ ...item })) };
}

/** Prisma skips `undefined` fields of an update instead of clearing them. */
function definedFields<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** Same unique columns as the Order table. */
const UNIQUE_ORDER_FIELDS = ['paymentOrderId', 'paymentId', 'deliveryRef'] as const;

export class MemoryOrderRepository implements OrderRepository {
  private readonly orders = new Map<number, Order>();

  async reserveStarsCheckout(id: number, checkoutId: string, version: number): Promise<boolean> {
    const current = this.orders.get(id);
    const reserved = current?.starsCheckoutId;
    if (current?.status !== 'awaiting_payment' || current.paymentMethod !== 'XTR' || current.starsInvoiceVersion !== version || (reserved && reserved !== checkoutId)) {
      return false;
    }
    current.starsCheckoutId = checkoutId;
    return true;
  }
  private nextId = 1;

  constructor(private readonly now: Now, private readonly events: MemoryOrderEventRepository) {}

  async replaceStarsInvoice(id: number, version: number, url: string): Promise<Order | null> {
    const current = this.orders.get(id);
    if (current?.status !== 'awaiting_payment' || !current.starsCheckoutId || current.starsInvoiceVersion !== version) return null;
    Object.assign(current, { starsCheckoutId: null, starsInvoiceVersion: version + 1, paymentUrl: url });
    return copyOrder(current);
  }

  async refund(id: number, paymentId: string, sandbox: boolean, at: Date): Promise<Order | null> {
    const order = this.orders.get(id);
    if (!order || !allowedSourcesFor('refunded').includes(order.status) || (order.paymentId && order.paymentId !== paymentId)) return null;
    const updated = { ...order, status: 'refunded' as const, paymentId, isSandbox: sandbox };
    this.save(updated);
    this.events.events.push({ orderId: id, type: 'refunded', createdAt: at });
    return copyOrder(updated);
  }

  async create(input: NewOrder): Promise<Order> {
    const order: Order = {
      ...input,
      items: input.items.map((item) => ({ ...item })),
      id: this.nextId++,
      paymentId: null,
      paymentUrl: null,
      paymentSyncedAt: null,
      nextPaymentSyncAt: this.now(),
      starsInvoiceVersion: 0,
      starsCheckoutId: null,
      isSandbox: false,
      promoCodeId: input.promoCodeId ?? null,
      deliveryRef: null,
      deliveryExpiresAt: null,
      codeReceivedAt: null,
      paidAt: null,
      completedAt: null,
      createdAt: this.now(),
    };
    this.save(order);
    return copyOrder(order);
  }

  async findById(id: number): Promise<Order | null> {
    const order = this.orders.get(id);
    return order ? copyOrder(order) : null;
  }

  async findByPaymentOrderId(paymentOrderId: string): Promise<Order | null> {
    const order = [...this.orders.values()].find((item) => item.paymentOrderId === paymentOrderId);
    return order ? copyOrder(order) : null;
  }

  async findPendingForApps(userId: number, appIds: readonly string[], createdAfter: Date): Promise<Order | null> {
    const wanted = new Set(appIds);
    const order = [...this.orders.values()]
      .filter(
        (item) =>
          item.userId === userId &&
          item.items.length === appIds.length &&
          item.items.every((orderItem) => wanted.has(orderItem.appId)) &&
          item.status === 'awaiting_payment' &&
          item.paymentUrl !== null &&
          item.createdAt > createdAfter,
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)[0];
    return order ? copyOrder(order) : null;
  }

  async listByUser(userId: number, limit: number): Promise<Order[]> {
    return [...this.orders.values()]
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id)
      .slice(0, limit)
      .map(copyOrder);
  }

  async historyPage(userId: number, statuses: readonly OrderStatus[], cursor: number | undefined, limit: number) {
    const owned = [...this.orders.values()].filter((order) => order.userId === userId);
    const page = owned.filter((order) => statuses.includes(order.status) && (cursor === undefined || order.id < cursor))
      .sort((a, b) => b.id - a.id).slice(0, limit).map(copyOrder);
    const counts = new Map<OrderStatus, number>();
    for (const order of owned) counts.set(order.status, (counts.get(order.status) ?? 0) + 1);
    return { page, totals: [...counts].map(([status, count]) => ({ status, count })) };
  }

  async listForPaymentSync(statuses: readonly OrderStatus[], createdAfter: Date, due: Date, limit: number): Promise<Order[]> {
    return [...this.orders.values()]
      .filter((item) => statuses.includes(item.status) && item.paymentId !== null && item.paymentMethod !== 'XTR'
        && (item.status === 'awaiting_payment' || item.createdAt > createdAfter) && (item.nextPaymentSyncAt ?? item.createdAt) <= due)
      .sort((a, b) => (a.nextPaymentSyncAt ?? a.createdAt).getTime() - (b.nextPaymentSyncAt ?? b.createdAt).getTime() || a.id - b.id)
      .slice(0, limit)
      .map(copyOrder);
  }

  async update(id: number, patch: Omit<OrderPatch, 'status'>): Promise<Order> {
    const current = this.orders.get(id);
    if (!current) throw new Error(`Order ${id} not found`);
    const updated = { ...current, ...definedFields(patch) };
    this.save(updated);
    return copyOrder(updated);
  }

  async markCodeReceived(id: number, at: Date): Promise<Order | null> {
    const current = this.orders.get(id);
    if (!current || current.codeReceivedAt) return null;
    const updated = { ...current, codeReceivedAt: at };
    this.save(updated);
    return copyOrder(updated);
  }

  async transition(
    id: number,
    from: readonly OrderStatus[],
    patch: OrderPatch & { status: OrderStatus },
  ): Promise<Order | null> {
    const current = this.orders.get(id);
    if (!current || !from.includes(current.status)) return null;
    const updated = { ...current, ...definedFields(patch) };
    this.save(updated);
    return copyOrder(updated);
  }

  async countPromoApps(promoCodeId: number, holdSince: Date): Promise<number> {
    return this.promoAppsUsed(promoCodeId, holdSince);
  }

  async createWithinPromo(
    order: NewOrder & { promoCodeId: number },
    maxApps: number,
    holdSince: Date,
  ): Promise<Order | null> {
    // The check and the insert run with no await in between, like under the row lock in Prisma.
    if (this.promoAppsUsed(order.promoCodeId, holdSince) + order.items.length > maxApps) return null;
    return this.create(order);
  }

  private promoAppsUsed(promoCodeId: number, holdSince: Date): number {
    return [...this.orders.values()]
      .filter((order) => order.promoCodeId === promoCodeId && holdsPromoApps(order, holdSince))
      .reduce((total, order) => total + order.items.length, 0);
  }

  /** Every order, for the stats. */
  snapshot(): Order[] {
    return [...this.orders.values()].map(copyOrder);
  }

  private save(order: Order): void {
    for (const field of UNIQUE_ORDER_FIELDS) {
      const value = order[field];
      const isTaken =
        value !== null && [...this.orders.values()].some((item) => item.id !== order.id && item[field] === value);
      if (isTaken) throw new Error(`Unique constraint failed on Order.${field}`);
    }
    this.orders.set(order.id, order);
  }
}

class MemoryCodeWaitAttemptRepository implements CodeWaitAttemptRepository {
  private attempts: readonly CodeWaitAttempt[] = [];

  constructor(private readonly now: Now) {}

  async create(input: NewCodeWaitAttempt): Promise<CodeWaitAttempt> {
    if (this.attempts.some((item) => item.idempotencyKey === input.idempotencyKey)) {
      throw new Error('Duplicate idempotency key');
    }
    const attempt: CodeWaitAttempt = { ...input, id: this.attempts.length + 1, waitId: null, createdAt: this.now() };
    this.attempts = [...this.attempts, attempt];
    return { ...attempt };
  }

  async findLatest(orderId: number, groupId: string): Promise<CodeWaitAttempt | null> {
    const found = this.attempts.filter((item) => item.orderId === orderId && item.groupId === groupId).at(-1);
    return found ? { ...found } : null;
  }

  async findByWaitId(orderId: number, waitId: string): Promise<CodeWaitAttempt | null> {
    const found = this.attempts.find((item) => item.orderId === orderId && item.waitId === waitId);
    return found ? { ...found } : null;
  }

  async setWaitId(id: number, waitId: string): Promise<void> {
    this.attempts = this.attempts.map((item) => (item.id === id ? { ...item, waitId } : item));
  }
}

export interface MemoryOrderEvent {
  orderId: number;
  type: string;
  data?: Record<string, unknown>;
  createdAt: Date;
}

export class MemoryOrderEventRepository implements OrderEventRepository {
  readonly events: MemoryOrderEvent[] = [];
  private readonly eventKeys = new Set<string>();

  constructor(private readonly now: Now) {}

  async add(orderId: number, type: string, data?: Record<string, unknown>): Promise<void> {
    this.events.push({ orderId, type, data, createdAt: this.now() });
  }

  async addOnce(orderId: number, type: string, key: string, data: Record<string, unknown>): Promise<boolean> {
    if (this.eventKeys.has(key)) return false;
    this.eventKeys.add(key);
    await this.add(orderId, type, data);
    return true;
  }

  async has(orderId: number, type: string): Promise<boolean> {
    return this.events.some((event) => event.orderId === orderId && event.type === type);
  }
}

class MemoryBroadcastRepository implements BroadcastRepository {
  private readonly broadcasts = new Map<number, Broadcast>();
  private nextId = 1;

  constructor(private readonly now: Now) {}

  async create(authorId: number): Promise<Broadcast> {
    const broadcast: Broadcast = {
      id: this.nextId++,
      authorId,
      status: 'awaiting_content',
      content: null,
      source: null,
      buttons: [],
      progressMessageId: null,
      cursorUserId: null,
      total: 0,
      sent: 0,
      blocked: 0,
      failed: 0,
      startedAt: null,
      finishedAt: null,
      createdAt: this.now(),
    };
    this.broadcasts.set(broadcast.id, broadcast);
    return { ...broadcast };
  }

  async findById(id: number): Promise<Broadcast | null> {
    const broadcast = this.broadcasts.get(id);
    return broadcast ? { ...broadcast } : null;
  }

  async findOpenDraft(authorId: number): Promise<Broadcast | null> {
    const found = [...this.broadcasts.values()]
      .filter((item) => item.authorId === authorId && DRAFT_STATUSES.includes(item.status))
      .at(-1);
    return found ? { ...found } : null;
  }

  async listByStatus(status: BroadcastStatus): Promise<Broadcast[]> {
    return [...this.broadcasts.values()].filter((item) => item.status === status).map((item) => ({ ...item }));
  }

  async update(id: number, patch: Omit<BroadcastPatch, 'status'>): Promise<Broadcast> {
    const current = this.broadcasts.get(id);
    if (!current) throw new Error(`Broadcast ${id} not found`);
    const updated = { ...current, ...patch };
    this.broadcasts.set(id, updated);
    return { ...updated };
  }

  async transition(
    id: number,
    from: readonly BroadcastStatus[],
    patch: BroadcastPatch & { status: BroadcastStatus },
  ): Promise<Broadcast | null> {
    const current = this.broadcasts.get(id);
    if (!current || !from.includes(current.status)) return null;
    const updated = { ...current, ...patch };
    this.broadcasts.set(id, updated);
    return { ...updated };
  }
}

export interface MemoryRepositories extends Repositories {
  orders: MemoryOrderRepository;
  orderEvents: MemoryOrderEventRepository;
}

export function createMemoryRepositories(now: Now = () => new Date()): MemoryRepositories {
  const users = new MemoryUserRepository(now);
  const orderEvents = new MemoryOrderEventRepository(now);
  const orders = new MemoryOrderRepository(now, orderEvents);
  return {
    users,
    orders,
    orderEvents,
    codeWaits: new MemoryCodeWaitAttemptRepository(now),
    broadcasts: new MemoryBroadcastRepository(now),
    settings: new MemorySettingRepository(),
    promoCodes: new MemoryPromoCodeRepository(now),
    stats: new MemoryStatsRepository({
      orders: () => orders.snapshot(),
      events: () => orderEvents.events,
      userCreationDates: () => users.creationDates(),
    }),
  };
}
